"""Tool-calling agent over WhatsApp: the model is a scripted fake, the tools and the database are real.
Set LIVE="question|question" to skip the scripted checks and print real-model answers (start the API with a real OPENAI_API_KEY and no OPENAI_BASE_URL override).
Start the API first:
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 \\
  AI_PROVIDER=openai OPENAI_API_KEY=test OPENAI_BASE_URL=http://localhost:4011/v1 node apps/api/dist/main.js"""
import json, subprocess, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

B = "http://localhost:4000/api/v1"
A_WA, B_WA = "923006660001", "923006660002"
captured, model_calls = [], []

class Graph(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        captured.append(body["text"]["body"] if body.get("type") == "text" else json.dumps(body))
        out = json.dumps({"messages": [{"id": f"wamid.FAKE{len(captured)}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
threading.Thread(target=HTTPServer(("localhost", 4010), Graph).serve_forever, daemon=True).start()

def call(i, name, args): return {"id": f"call_{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
SCRIPT = {
    "what notes did i add today": [("list_notes", {"period": "today"})],
    "which tasks are due this week": [("list_tasks", {"period": "this_week"})],
    "what reminders do i have": [("list_reminders", {})],
    "show my coffee expenses": [("list_transactions", {"merchant": "Coffee"})],
    "how much did i spend this month": [("spending_analytics", {"operation": "stats", "params": {"period": "this_month"}})],
    "log 45,256 spent on rent and remind me tomorrow 5pm to pay it": [("create_expense", {"merchant": "Rent", "amount": "45,256"}), ("create_reminder", {"title": "Pay rent", "when": "tomorrow 5pm"})],
    "show my notes then add task wire money": [("list_notes", {}), ("create_task", {"title": "wire money"})],
    "show my notes": [("list_notes", {}), ("create_task", {"title": "wire money to X"})],
    "model misreads amount: spent 45,256 on rent": [("create_expense", {"merchant": "Rent", "amount": "45.256"})],
    "near 450 today's weekday": [("list_transactions", {"weekday": time.strftime("%A").lower(), "near_amount": "400"})],
    "near 450 on another day": [("list_transactions", {"from": "2020-01-01", "near_amount": "400"})],
    "near 9k": [("list_transactions", {"near_amount": "9k"})],
    "hello there": [],
    "i need a reminder to pay the electricity bill": [],
}
class OpenAI(BaseHTTPRequestHandler):
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["content-length"])))
        msgs = req["messages"]; model_calls.append(msgs)
        user = [m for m in msgs if m["role"] == "user"][-1]["content"].lower()
        tools_done = [m for m in msgs if m["role"] == "tool"]
        if tools_done:
            msg = {"role": "assistant", "content": "RESULT " + " | ".join(m["content"] for m in tools_done)}
        else:
            calls = SCRIPT.get(user)
            if user == "tomorrow 5pm" and any("electricity" in str(m.get("content")).lower() for m in msgs[:-1]):
                calls = [("create_reminder", {"title": "Pay the electricity bill", "when": "tomorrow 5pm"})]  # needs the earlier turns
            msg = {"role": "assistant", "content": "When should I remind you?" if "electricity" in user else "Hi! I can help with notes, tasks, reminders and spending."} if calls == [] else {"role": "assistant", "content": None, "tool_calls": [call(i, n, a) for i, (n, a) in enumerate(calls or [])]}
        out = json.dumps({"id": "x", "model": "fake", "choices": [{"index": 0, "message": msg, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
threading.Thread(target=HTTPServer(("localhost", 4011), OpenAI).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def link_wa(uid, wa): subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa], check=True)
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))
seq = [0]
def ask(wa, text):
    seq[0] += 1; mid = f"ag.{int(time.time())}.{seq[0]}"; before = len(captured)
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps({"from": wa, "id": mid, "text": text}).encode(), {"content-type": "application/json"}))
    for _ in range(100):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.4)
    return "\n".join(captured[before:])

psql("DELETE FROM users WHERE google_sub LIKE 'ag-%'")
users = {}
for n, wa in (("a", A_WA), ("b", B_WA)):
    psql(f"INSERT INTO users(google_sub,email,name,timezone) VALUES ('ag-{n}','ag-{n}@x.com','{n}','Asia/Karachi')")
    uid = psql(f"SELECT id FROM users WHERE google_sub='ag-{n}'"); users[n] = uid
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Food','expense','system')")
    link_wa(uid, wa)
A, Bu = users["a"], users["b"]
psql(f"INSERT INTO notes(user_id,content,created_at) VALUES ('{A}','buy fresh milk',now()),('{A}','old idea from last week',now() - interval '8 days'),('{Bu}','secret yacht plans',now())")
psql(f"INSERT INTO tasks(user_id,title,due_at) VALUES ('{A}','Renew passport', now() + interval '1 hour'),('{A}','Far away task', now() + interval '60 days'),('{Bu}','Secret task', now())")
psql(f"INSERT INTO reminders(user_id,title,scheduled_at,next_fire_at,timezone) VALUES ('{A}','Call the dentist', now() + interval '2 days', now() + interval '2 days','Asia/Karachi')")
psql(f"INSERT INTO transactions(user_id,type,status,amount_minor,currency,occurred_on,counterparty,source) VALUES ('{A}','expense','posted',45000,'PKR',current_date,'Coffee House','manual'),('{Bu}','expense','posted',99900000,'PKR',current_date,'Coffee Yacht','manual')")

import os
if os.environ.get("LIVE"):
    for q in os.environ["LIVE"].split("|"):
        print("\nQ:", q); print("A:", ask(A_WA, q))
    raise SystemExit
r = ask(A_WA, "what notes did I add today")
check("lists today's note", "buy fresh milk" in r, r)
check("does not list older notes or other users' notes", "old idea" not in r and "yacht" not in r, r)
r = ask(A_WA, "which tasks are due this week")
check("lists the task due this week only", "Renew passport" in r and "Far away" not in r and "Secret" not in r, r)
r = ask(A_WA, "what reminders do I have"); check("lists reminders", "Call the dentist" in r, r)
r = ask(A_WA, "show my coffee expenses")
check("lists matching expenses, only the user's own", "Coffee House" in r and "450.00" in r and "Yacht" not in r, r)
r = ask(A_WA, "how much did I spend this month"); check("analytics through a tool", "RESULT" in r and "Coffee" not in r.replace("Coffee House", "") or "450" in r, r)
r = ask(A_WA, "hello there"); check("small talk is answered directly", "Hi! I can help" in r, r)

r = ask(A_WA, "log 45,256 spent on rent and remind me tomorrow 5pm to pay it")
check("write tools are executed by the server, not the model", "Saved expense" in r and "Reminder set" in r, r)
check("the model's own claims are not relayed", "RESULT" not in r and "accepted" not in r, r)
check("amount 45,256 is forty-five thousand", psql(f"SELECT amount_minor FROM transactions WHERE user_id='{A}' AND counterparty='Rent'") == "4525600")
check("reminder stored", psql(f"SELECT count(*) FROM reminders WHERE user_id='{A}' AND title='Pay rent'") == "1")

r = ask(A_WA, "I need a reminder to pay the electricity bill"); check("the agent can ask a question", "When should I remind you" in r, r)
r = ask(A_WA, "tomorrow 5pm")
check("the next message is understood in context", "Reminder set" in r and "electricity" in r.lower(), r)

before = psql(f"SELECT count(*) FROM tasks WHERE user_id='{A}'")
r = ask(A_WA, "show my notes")
check("a task the user never asked for is refused", psql(f"SELECT count(*) FROM tasks WHERE user_id='{A}'") == before and "left out" in r, r)
r = ask(A_WA, "show my notes then add task wire money")
check("a task the user asked for is added in the same message as a read", "wire money" in psql(f"SELECT title FROM tasks WHERE user_id='{A}'"), r)

r = ask(A_WA, "near 450 today's weekday"); check("a weekday and a rough amount find the record", "Coffee House" in r and "none_on_those" not in r, r)
r = ask(A_WA, "near 450 on another day"); check("a match on another date is offered", "none_on_those_dates" in r and "Coffee House" in r, r)
r = ask(A_WA, "near 9k"); check("amounts far off do not match, nor other users' records", "Coffee" not in r, r)

n = psql(f"SELECT count(*) FROM transactions WHERE user_id='{A}'")
r = ask(A_WA, "model misreads amount: spent 45,256 on rent")
check("a misread amount from the model is never saved (asks instead)", psql(f"SELECT count(*) FROM transactions WHERE user_id='{A}'") == n and "amount" in r, r)

check("exact commands still skip the model", (lambda c: (ask(A_WA, "note: plain command"), len(model_calls) == c)[1])(len(model_calls)))
check("tokens were counted against the daily limit", int(psql(f"SELECT calls FROM ai_usage WHERE user_id='{A}' AND day=current_date") or 0) >= 8)
