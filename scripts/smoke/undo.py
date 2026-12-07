"""Undo, corrections, reply-bound targets and strict per-user ordering. Needs the fake-Graph setup from orchestration.py:
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 node apps/api/dist/main.js
"""
import base64, json, struct, subprocess, threading, time, urllib.request, zlib
from http.server import BaseHTTPRequestHandler, HTTPServer
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)

B = "http://localhost:4000/api/v1"; FROM = "923001112233"; captured = []
class Fake(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        captured.append(body["text"]["body"] if body.get("type") == "text" else json.dumps(body))
        out = json.dumps({"messages": [{"id": f"wamid.FAKE{time.time_ns()}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
threading.Thread(target=HTTPServer(("localhost", 4010), Fake).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))
n = [0]
def post(text, mid=None, reply_to=None, image=None):
    n[0] += 1; mid = mid or f"undo.{n[0]}"
    body = {"from": FROM, "id": mid, "text": text}
    if reply_to: body["reply_to"] = reply_to
    if image: body["image_base64"] = base64.b64encode(image).decode()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps(body).encode(), {"content-type": "application/json"}))
    return mid
def done(mid):
    for _ in range(150):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") in ("done","needs_review","failed"): break
        time.sleep(0.1)
    time.sleep(0.3)
def send(text, **kw):
    before = len(captured); mid = post(text, **kw); done(mid); return mid, captured[before:]
def bot_id(mid): return psql(f"SELECT provider_message_id FROM outbound_messages WHERE in_reply_to=(SELECT id FROM inbound_messages WHERE provider_message_id='{mid}') ORDER BY sent_at DESC LIMIT 1")
def live(table="transactions", where="true"): return int(psql(f"SELECT count(*) FROM {table} WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND {where} AND {'deleted_at IS NULL' if table!='reminders' else 'true'}"))
def png(rgb):
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB",1,1,8,2,0,0,0)) + chunk(b"IDAT", zlib.compress(b"\x00"+bytes(rgb))) + chunk(b"IEND", b"")

psql("DELETE FROM users WHERE google_sub='undo'")  # start clean: an old run's records would be undone first
psql("INSERT INTO users(google_sub,email,name) VALUES ('undo','undo@x.com','U')")
uid = psql("SELECT id FROM users WHERE google_sub='undo'")
psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Other','expense','system')")
link_wa(uid, FROM)

# ---- ordering: messages sent back-to-back must be handled in arrival order ----
ok = True
for i in range(8):
    before = len(captured)
    a = post(f"spent {100+i} on tea"); b = post("undo"); done(b); done(a)
    state = psql(f"SELECT count(*) FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND amount_minor={(100+i)*100} AND deleted_at IS NULL")
    undone = psql(f"SELECT count(*) FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND amount_minor={(100+i)*100} AND deleted_at IS NOT NULL")
    if (state, undone) != ("0", "1"): ok = False; print("   out of order at round", i, state, undone, captured[before:])
check("8 rapid 'spend then undo' pairs always run in order", ok)
check("no stray live expenses after the stress run", live("transactions", "type='expense'") == 0)

# ---- plain undo ----
mid, r = send("spent 500 on lunch"); check("saved", live("transactions", "amount_minor=50000")==1)
mid, r = send("undo"); check("undo removes the latest save", live("transactions", "amount_minor=50000")==0 and "Undone" in r[0], str(r))
mid, r = send("undo"); check("nothing left to undo is explained, not an error", "nothing" in r[0].lower() or "don't see" in r[0].lower(), str(r))
check("undone record is soft-deleted and audited", psql("SELECT count(*) FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND amount_minor=50000 AND deleted_at IS NOT NULL")=="1" and psql("SELECT count(*) FROM audit_logs WHERE action='expense.deleted'")!="0")

# ---- reply-bound targets ----
a, _ = send("note: first thing"); b, _ = send("note: second thing")
mid, r = send("undo", reply_to=bot_id(a))
check("replying to an older confirmation undoes that one only", live("notes", "content='first thing'")==0 and live("notes", "content='second thing'")==1 and "first thing" in r[0], str(r))
mid, r = send("undo"); check("plain undo then takes the latest remaining", live("notes", "content='second thing'")==0)

# ---- multi-action undo ----
multi = {"actions": [
    {"type": "income.create", "payload": {"source": "salary", "amount_minor": 25000000, "currency": "PKR", "received_on": None}},
    {"type": "note.create", "payload": {"content": "review in December"}},
    {"type": "reminder.create", "payload": {"title": "Submit report", "date_expression": "tomorrow 9am"}}], "needs_clarification": False}
m, _ = send("mock:" + json.dumps(multi))
check("multi-action message created three records", live("transactions", "type='income'")==1 and live("notes", "content='review in December'")==1 and psql("SELECT count(*) FROM reminders WHERE title='Submit report' AND status='active'")=="1")
mid, r = send("undo", reply_to=bot_id(m))
check("undo removes everything that message created", live("transactions", "type='income'")==0 and live("notes", "content='review in December'")==0 and psql("SELECT count(*) FROM reminders WHERE title='Submit report' AND status='active'")=="0" and r[0].count(";")==2, str(r))

# ---- corrections ----
mid, r = send("spent 3200 on groceries")
mid, r = send("that was 3500")
check("correction changes the amount", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='groceries' AND deleted_at IS NULL")=="350000" and "→" in r[0], str(r))
mid, r = send("actually 2.5k"); check("correction understands suffixes", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='groceries' AND deleted_at IS NULL")=="250000", str(r))
check("correction is audited with before/after", psql("SELECT count(*) FROM audit_logs WHERE action='expense.updated' AND metadata::text LIKE '%amount_minor%'")!="0")
mid, r = send("that was 10.999"); check("over-precise amount is refused, not rounded", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='groceries' AND deleted_at IS NULL")=="250000", str(r))

today = time.strftime("%Y-%m-%d")
receipt = {"merchant":"Carrefour","transaction_date":today,"currency":"PKR","subtotal_minor":None,"tax_minor":None,"discount_minor":None,"total_minor":425000,"payment_method":None,"category":"Groceries","items":[],"confidence":{"merchant":0.98,"transaction_date":0.96,"currency":0.99,"total":0.5},"warnings":[]}
rid, r = send("mock:" + json.dumps(receipt), image=png((9,9,9)))
check("uncertain receipt waits for review", psql("SELECT status FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="pending_review", str(r))
mid, r = send("that was 4250", reply_to=bot_id(rid))
check("correcting a pending receipt fixes and confirms it", psql("SELECT status||':'||amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="posted:425000", str(r))

# ---- refusals ----
mid, r = send("undo", reply_to="wamid.UNKNOWN"); check("unknown reply target is handled", "nothing" in r[0].lower(), str(r))
old, _ = send("note: old one")
psql(f"UPDATE inbound_messages SET received_at = now() - interval '30 minutes' WHERE provider_message_id='{old}'")
mid, r = send("undo", reply_to=bot_id(old)); check("undo expires after 10 minutes", live("notes", "content='old one'")==1 and "10 minutes" in r[0], str(r))
mid, r = send("that was 99")
check("a bare correction applies to the latest recent save", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="9900", str(r))
mid, r = send("undo")
check("undo right after a correction reverts it instead of deleting the expense",
      psql("SELECT amount_minor||':'||(deleted_at IS NULL) FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="425000:true" and "Reverted" in r[0], str(r))
mid, r = send("that was 1234"); mid, r = send("actually 2000")
check("repeated corrections stack on the same record", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="200000", str(r))
mid, r = send("undo"); check("undo reverts only the latest correction", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="123400", str(r))
mid, r = send("undo"); check("next undo reverts the one before", psql("SELECT amount_minor FROM transactions WHERE user_id=(SELECT id FROM users WHERE google_sub='undo') AND counterparty='Carrefour'")=="425000", str(r))
