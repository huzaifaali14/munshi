"""WhatsApp text -> actions -> records, with a fake Graph API capturing every reply.

Start the API pointing at the fake server before running (takes ~75s: one forced re-run waits for the sweeper):
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 node apps/api/dist/main.js
"""
import json, subprocess, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)

B = "http://localhost:4000/api/v1"
FROM = "923001112233"
captured = []

class Fake(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        captured.append(body["text"]["body"] if body.get("type") == "text" else json.dumps(body))
        out = json.dumps({"messages": [{"id": f"wamid.FAKE{len(captured)}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
server = HTTPServer(("localhost", 4010), Fake)
threading.Thread(target=server.serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra else "" if cond else ""))
seq = [0]
def send(text, mid=None):
    seq[0] += 1; mid = mid or f"orch.{seq[0]}"; before = len(captured)
    r = urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps({"from": FROM, "id": mid, "text": text}).encode(), {"content-type": "application/json"})
    urllib.request.urlopen(r)
    for _ in range(100):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.4)
    return mid, captured[before:]
def count(table, where="true"): return int(psql(f"SELECT count(*) FROM {table} WHERE {where}"))

psql("INSERT INTO users(google_sub,email,name) VALUES ('orch','orch@x.com','O') ON CONFLICT DO NOTHING")
uid = psql("SELECT id FROM users WHERE google_sub='orch'")
psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Fuel','expense','system'),('{uid}','Salary','income','system')")
link_wa(uid, FROM)

# --- explicit commands ---
mid, r = send("note: my next review is in December")
check("note command saves a note", count("notes", "dedupe_key IS NOT NULL")==1 and "Note saved" in r[0], str(r))
mid, r = send("spent 500 on lunch")
check("expense command -> whatsapp expense", psql("SELECT source||':'||amount_minor||':'||currency||':'||counterparty FROM transactions WHERE type='expense'")=="whatsapp:50000:PKR:lunch" and "Saved expense" in r[0], str(r))
mid, r = send("spent 2.5k on fuel")
check("suffix amounts are exact", count("transactions", "amount_minor=250000")==1)
mid, r = send("received 2.5 lakh from freelance")
check("income command", count("transactions", "type='income' AND amount_minor=25000000")==1 and "Saved income" in r[0], str(r))
mid, r = send("remind me tomorrow 5pm to call Sam")
check("reminder resolved in the user's time zone", psql("SELECT to_char(scheduled_at AT TIME ZONE 'Asia/Karachi','HH24:MI')||':'||timezone FROM reminders WHERE title='call Sam'")=="17:00:Asia/Karachi" and "Reminder set" in r[0], str(r))
mid, r = send("task: submit the report")
check("task command", count("tasks", "title='submit the report'")==1 and "Task added" in r[0], str(r))

# --- multi-action message (AC-08), then forced re-run (AC-04) ---
multi = {"actions": [
    {"type": "income.create", "payload": {"source": "salary", "amount_minor": 25000000, "currency": "PKR", "received_on": None}},
    {"type": "note.create", "payload": {"content": "My next review is in December."}},
    {"type": "reminder.create", "payload": {"title": "Submit the report", "date_expression": "tomorrow 9am"}},
], "needs_clarification": False}
mid, r = send("mock:" + json.dumps(multi))
check("multi-action: three independent records", count("message_actions", f"inbound_message_id=(SELECT id FROM inbound_messages WHERE provider_message_id='{mid}') AND status='done'")==3)
check("multi-action: one reply, one line per action", len(r)==1 and len(r[0].splitlines())==3, str(r))
check("multi-action: salary income created once", count("transactions", "type='income' AND counterparty='salary'")==1)
check("multi-action: reminder at 09:00 local", psql("SELECT to_char(scheduled_at AT TIME ZONE 'Asia/Karachi','HH24:MI') FROM reminders WHERE title='Submit the report'")=="09:00")
first_reply = r[0]
snapshot = (count("transactions"), count("notes"), count("reminders"), count("message_actions"))

# --- clarification flow ---
mid, r = send("remind me next friday to renew passport")
check("ambiguous date asks one question and saves nothing", "renew passport" in r[0] and count("reminders", "title='renew passport'")==0 and count("pending_actions", "status='open'")==1, str(r))
mid, r = send("tomorrow 10am")
check("answer completes the reminder", count("reminders", "title='renew passport'")==1 and count("pending_actions", "status='confirmed'")==1 and "Reminder set" in r[0], str(r))
mid, r = send("remind me next monday to file taxes")
mid, r = send("note: unrelated thought")
check("unrelated message abandons the pending question", count("reminders", "title='file taxes'")==0 and count("notes", "content='unrelated thought'")==1 and count("pending_actions", "status='open'")==0, str(r))
send("remind me next tuesday to book flights"); mid, r = send("cancel")
check("cancel drops the pending action", "cancelled" in r[0].lower() and count("reminders", "title='book flights'")==0)

# --- partial failure, invalid router output, queries, help ---
partial = {"actions": [
    {"type": "note.create", "payload": {"content": "partial ok"}},
    {"type": "reminder.create", "payload": {"title": "Too late", "date_expression": "2020-01-01 09:00"}},
], "needs_clarification": False}
mid, r = send("mock:" + json.dumps(partial))
check("a failing action does not block the others", count("notes", "content='partial ok'")==1 and "Couldn't set that reminder" in r[0] and psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'")=="needs_review", str(r))
mid, r = send("mock:{\"actions\":[{\"type\":\"delete.everything\",\"payload\":{}}],\"needs_clarification\":false}")
check("non-allowlisted action from the router is rejected", "couldn't understand" in r[0].lower() and psql(f"SELECT error FROM inbound_messages WHERE provider_message_id='{mid}'")=="router_invalid", str(r))
before = (count("transactions"), count("notes"), count("tasks"), count("reminders"))
mid, r = send("summary")
check("summary answers from posted data", "This month" in r[0] and "PKR" in r[0] and "income PKR 250,000.00" not in r[0].split("\n")[0] or "income" in r[0], str(r))
mid, r = send("search december"); check("search finds the note", "December" in r[0], str(r))
mid, r = send("recent expenses"); check("recent expenses lists items", "lunch" in r[0], str(r))
check("queries create nothing", before == (count("transactions"), count("notes"), count("tasks"), count("reminders")))
mid, r = send("what's the weather"); check("unknown text gets guidance, no records", "note:" in r[0] and before == (count("transactions"), count("notes"), count("tasks"), count("reminders")), str(r))
mid, r = send("help"); check("help", "receipt" in r[0].lower())

# --- retry safety: delete the finished job and make the sweeper pick the multi-action message up again ---
multi_id = psql("SELECT id FROM inbound_messages WHERE text LIKE 'mock:%income.create%'")
subprocess.run(["docker","compose","exec","-T","redis","redis-cli","DEL",f"bull:inbound-messages:{multi_id}"],capture_output=True)
psql(f"UPDATE inbound_messages SET status='received', received_at=now()-interval '5 minutes' WHERE id='{multi_id}'")
before_n = len(captured)
print("waiting for sweeper to re-run the multi-action message (up to 75s)...")
for _ in range(75):
    if len(captured) > before_n: break
    time.sleep(1)
time.sleep(1)
check("re-run replays the same confirmation", len(captured) > before_n and captured[before_n] == first_reply)
check("re-run creates no duplicates", (count("transactions", "type='income' AND counterparty='salary'"), count("reminders", "title='Submit the report'")) == (1, 1))
check("re-run: still exactly 3 action rows", count("message_actions", f"inbound_message_id='{multi_id}'")==3)
check("every sent reply was recorded as sent", count("outbound_messages", "status='sent'") == len(captured) and count("outbound_messages", "status NOT IN ('sent')")==0)
