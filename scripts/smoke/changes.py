"""Editing, deleting, restoring and confirming saved records from chat. The agent is a scripted fake (it only picks the tool
and copies the user's words); finding the record, the checks, undo, the trash and the database are real. Start the API first:
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 \\
  AI_PROVIDER=openai OPENAI_API_KEY=test OPENAI_BASE_URL=http://localhost:4011/v1 node apps/api/dist/main.js"""
import base64, datetime, hashlib, json, struct, subprocess, threading, time, urllib.request, zlib
from http.server import BaseHTTPRequestHandler, HTTPServer

B = "http://localhost:4000/api/v1"
A_WA, B_WA = "923009990011", "923009990012"
texts = []

class Graph(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        if not self.path.endswith("/media"):
            body = json.loads(raw)
            if body.get("type") == "text": texts.append(body["text"]["body"])
        out = json.dumps({"id": "media.1", "messages": [{"id": f"wamid.C{time.time_ns()}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)

def call(i, name, args): return {"id": f"call_{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
# A weekday three days ahead: on that day itself "friday" is rightly asked about (today or next week?).
day = (datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5))) + datetime.timedelta(days=3)).strftime("%A")
SCRIPT = {
    f"move the dentist reminder to {day.lower()} 6pm": [("update_item", {"kind": "reminder", "name": "dentist", "changes": {"when": f"{day.lower()} 6pm"}})],
    "delete my fridge warranty": [("delete_item", {"kind": "document", "name": "fridge warranty"})],
    "delete the fridge one": [("delete_item", {"kind": "document", "name": "fridge"})],
    "rename passport scan to passport 2026": [("update_item", {"kind": "document", "name": "passport scan", "changes": {"name": "Passport 2026"}})],
    "change document name photo (id) - added on 2026-12-23 to mom id back": [("update_item", {"kind": "document", "name": "Photo (ID)", "changes": {"name": "Mom id back"}})],
    "rename the photo to mom id back": [("update_item", {"kind": "document", "name": "photo", "changes": {"name": "Mom id back"}})],
    "rename my document to passport": [("update_item", {"kind": "document", "name": "document", "changes": {"name": "Passport"}})],
    "change cafe flo to 650": [("update_item", {"kind": "expense", "name": "cafe flo", "changes": {"amount": "650"}})],
    "i called the bank, mark it done": [("update_item", {"kind": "task", "name": "call the bank", "changes": {"status": "done"}})],
    "delete all expenses from today": [("delete_item", {"kind": "expense", "name": "", "when": "today", "all": True})],
    "bring back cafe flo": [("restore_item", {"kind": "expense", "name": "cafe flo"})],
    "what does this pdf say?": [("delete_item", {"kind": "document", "name": "passport"})],
    "delete my passport": [("delete_item", {"kind": "document", "name": "passport"})],
    "set the passport expiry to 1 march 2030": [("update_item", {"kind": "document", "name": "passport", "changes": {"when": "1 march 2030"}})],
    "change cafe flo to 99000": [("update_item", {"kind": "expense", "name": "cafe flo", "changes": {"amount": "9,900"}})],
    "add drink water to my diet note": [("update_item", {"kind": "note", "name": "diet", "changes": {"append": "drink water"}})],
    "clear out today's expenses": [("delete_item", {"kind": "expense", "name": "shop one"}), ("delete_item", {"kind": "expense", "name": "shop two"})],
    "how much at ahmad cash n cary": [("list_transactions", {"merchant": "ahmad cash n cary"})],
}
CLIVE = "PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545"
ATM = "Dear Customer, Rs. 3,000 has been withdrawn from ATM HBL GULBERG on 17-Dec-2026"
PAY = "Your account has been credited with PKR 90,000 salary on 01-Dec-2026"
for alert, c in ((CLIVE, ("create_expense", {"merchant": "CLIVE LAHORE", "amount": "1,078.40", "currency": "PKR", "date": "2026-12-18"})),
                 (CLIVE.replace("351545", "351546"), ("create_expense", {"merchant": "CLIVE LAHORE", "amount": "1,078.40", "currency": "PKR", "date": "2026-12-18"})),
                 (ATM, ("create_expense", {"merchant": "HBL GULBERG", "amount": "3,000", "currency": "PKR", "date": "2026-12-17"})),
                 (PAY, ("create_income", {"source": "Salary", "amount": "90,000", "currency": "PKR", "date": "2026-12-01"}))):
    SCRIPT[alert.lower()] = [c]
RECEIPT = {"merchant": "Imtiaz", "transaction_date": time.strftime("%Y-%m-%d"), "currency": "PKR", "subtotal": None, "tax": None, "discount": None, "total": "1,200", "payment_method": None, "category": None, "items": [],
           "confidence": {"merchant": 0.95, "transaction_date": 0.95, "currency": 0.95, "total": 0.4}, "warnings": []}

class OpenAI(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["content-length"])))
        msgs = req["messages"]
        if not req.get("tools"):
            content = json.dumps(RECEIPT if "receipt" in msgs[0]["content"] else {"document_type": None})
            msg = {"role": "assistant", "content": content}
        elif any(m["role"] == "tool" for m in msgs):
            shown = [m for m in msgs if m["role"] == "tool"][-1]["content"]
            msg = {"role": "assistant", "content": f"RESULT {shown}" if '"count"' in shown else None}
        else:
            user = [m for m in msgs if m["role"] == "user"][-1]["content"].lower()
            calls = SCRIPT.get(user, [])
            msg = {"role": "assistant", "content": None, "tool_calls": [call(i, n, a) for i, (n, a) in enumerate(calls)]} if calls else {"role": "assistant", "content": "ok"}
        out = json.dumps({"id": "x", "model": "fake", "choices": [{"index": 0, "message": msg, "finish_reason": "stop"}], "usage": {"prompt_tokens": 1, "completion_tokens": 1}}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)

for port, h in ((4010, Graph), (4011, OpenAI)):
    threading.Thread(target=HTTPServer(("localhost", port), h).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def link_wa(uid, wa): subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa], check=True)
fails = [0]
def check(name, cond, extra=""):
    if not cond: fails[0] += 1
    print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))
def png(seed):
    def chunk(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00" + bytes([seed, 7, 9]))) + chunk(b"IEND", b"")

seq = [0]
def send(wa, text, image=None):
    seq[0] += 1; mid = f"ch.{int(time.time())}.{seq[0]}"; t0 = len(texts)
    body = {"from": wa, "id": mid, **({"text": text} if text else {})}
    if image: body["image_base64"] = base64.b64encode(image).decode()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps(body).encode(), {"content-type": "application/json"}))
    for _ in range(150):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.5)
    return "\n".join(texts[t0:])

psql("DELETE FROM users WHERE google_sub LIKE 'ch-%'")
users = {}
for n, wa in (("a", A_WA), ("b", B_WA)):
    psql(f"INSERT INTO users(google_sub,email,name,timezone) VALUES ('ch-{n}','ch-{n}@x.com','{n}','Asia/Karachi')")
    users[n] = psql(f"SELECT id FROM users WHERE google_sub='ch-{n}'"); link_wa(users[n], wa)
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{users[n]}','Food','expense','system')")
A = users["a"]
docs = lambda: psql(f"SELECT coalesce(string_agg(title, ',' ORDER BY created_at), '') FROM documents WHERE user_id='{A}' AND deleted_at IS NULL")

for i, name in enumerate(("Fridge warranty", "Passport scan", "Fridge receipt")): send(A_WA, f"save {name}", png(20 + i))
check("three documents saved", docs() == "Fridge warranty,Passport scan,Fridge receipt", docs())

r = send(A_WA, "delete my fridge warranty")
check("deleting by name removes exactly that document", docs() == "Passport scan,Fridge receipt" and "Deleted “Fridge warranty" in r and "undo" in r, f"{docs()} {r}")
r = send(A_WA, "undo")
check("undo brings it back", docs() == "Fridge warranty,Passport scan,Fridge receipt" and "Brought it back" in r, f"{docs()} {r}")

r = send(A_WA, "delete the fridge one")
check("two matches are listed and nothing is deleted", "1. Fridge receipt" in r and "2. Fridge warranty" in r and docs().count(",") == 2, f"{docs()} {r}")
r = send(A_WA, "2")
check("picking a number deletes that one", docs() == "Passport scan,Fridge receipt", f"{docs()} {r}")
r = send(A_WA, "2")
check("a number after the list was answered is not a pick again", docs() == "Passport scan,Fridge receipt", f"{docs()} {r}")

r = send(A_WA, "rename passport scan to Passport 2026")
check("renaming a document", docs() == "Passport 2026,Fridge receipt" and "Passport 2026" in r, f"{docs()} {r}")
r = send(A_WA, "set the passport expiry to 1 march 2030")
check("setting a document's expiry date", psql(f"SELECT expiry_date FROM documents WHERE user_id='{A}' AND title='Passport 2026'") == "2030-03-01", r)

r = send(A_WA, "what does this pdf say?")
check("a delete the user never asked for is refused", "Passport 2026" in docs() and "left out a change" in r, f"{docs()} {r}")
r = send(B_WA, "delete my passport")
check("another user's documents can't be found or deleted", "couldn't find" in r and "Passport 2026" in docs(), r)

send(A_WA, "spent 500 on lunch at Cafe Flo"); send(A_WA, "spent 300 on fuel")
amt = lambda: psql(f"SELECT amount_minor FROM transactions WHERE user_id='{A}' AND counterparty ILIKE 'lunch at cafe flo%' AND deleted_at IS NULL") or psql(f"SELECT string_agg(counterparty||'='||amount_minor, ',') FROM transactions WHERE user_id='{A}' AND deleted_at IS NULL")
r = send(A_WA, "change cafe flo to 650")
check("changing an expense's amount", amt() == "65000" and "650" in r, f"{amt()} {r}")
r = send(A_WA, "change cafe flo to 99000")
check("a new amount the user didn't write is refused", amt() == "65000", f"{amt()} {r}")
r = send(A_WA, "undo")
check("undo restores the old amount", amt() == "50000" and "Changed it back" in r, f"{amt()} {r}")

send(A_WA, "task: call the bank")
r = send(A_WA, "i called the bank, mark it done")
check("ticking off a task", psql(f"SELECT status FROM tasks WHERE user_id='{A}' AND title ILIKE '%bank%'") == "done" and "Done" in r, r)

send(A_WA, "remind me tomorrow 9am to go to the dentist")
r = send(A_WA, f"move the dentist reminder to {day.lower()} 6pm")
when = psql(f"SELECT to_char(scheduled_at AT TIME ZONE 'Asia/Karachi', 'Dy HH24:MI') FROM reminders WHERE user_id='{A}' AND title ILIKE '%dentist%'")
check("moving a reminder", when == f"{day[:3]} 18:00", f"{when} {r}")

live = lambda: psql(f"SELECT count(*) FROM transactions WHERE user_id='{A}' AND deleted_at IS NULL")
r = send(A_WA, "delete all expenses from today")
check("deleting all asks for a yes first and deletes nothing yet", live() == "2" and "Reply \"yes\"" in r and "2 expenses" in r, f"{live()} {r}")
r = send(A_WA, "yes")
check("yes deletes them all", live() == "0" and "Deleted 2 expenses" in r, f"{live()} {r}")
r = send(A_WA, "bring back cafe flo")
check("restoring a deleted expense by name", live() == "1" and "Restored" in r, f"{live()} {r}")

tok = "ch-token-a-1234567"
psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{A}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day')")
trash = json.load(urllib.request.urlopen(urllib.request.Request(B + "/trash", headers={"cookie": f"munshi_session={tok}"})))["items"]
check("the trash lists what was deleted", any(i["kind"] == "document" and i["label"].startswith("Fridge warranty") for i in trash) and any(i["kind"] == "expense" for i in trash), str(trash))
doc = next(i for i in trash if i["kind"] == "document")
urllib.request.urlopen(urllib.request.Request(B + f"/trash/document/{doc['id']}/restore", b"", {"cookie": f"munshi_session={tok}", "origin": "http://localhost:3000"}, method="POST"))
check("restoring from the trash", "Fridge warranty" in docs(), docs())

r = send(A_WA, "", png(40))
r = send(A_WA, "2")
pending = lambda: psql(f"SELECT status FROM transactions WHERE user_id='{A}' AND counterparty='Imtiaz' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1")
check("an unsure receipt is saved for review with a way to confirm it", pending() == "pending_review" and "Reply \"confirm\"" in r, f"{pending()} {r}")
r = send(A_WA, "confirm")
check("confirm accepts it", pending() == "posted" and "Confirmed" in r, f"{pending()} {r}")
r = send(A_WA, "undo")
check("undo puts it back to review", pending() == "pending_review", f"{pending()} {r}")
r = send(A_WA, "the total is 1300")
total = psql(f"SELECT amount_minor||':'||status FROM transactions WHERE user_id='{A}' AND counterparty='Imtiaz' AND deleted_at IS NULL")
check("stating the total fixes and confirms it", total == "130000:posted", f"{total} {r}")

r = send(A_WA, f"delete Fridge receipt (Invoice) - Added on {time.strftime('%Y-%m-%d')}")
check("a line copied from the document list deletes that document", "Deleted “Fridge receipt" in r and "Fridge receipt" not in docs(), f"{docs()} {r}")

send(A_WA, "note: diet plan"); r = send(A_WA, "add drink water to my diet note")
check("adding to a note keeps its text", psql(f"SELECT content FROM notes WHERE user_id='{A}'") == "diet plan\ndrink water", r)
r = send(A_WA, "undo")
check("undo removes only the added text", psql(f"SELECT content FROM notes WHERE user_id='{A}'") == "diet plan", r)

send(A_WA, "spent 10 on shop one"); send(A_WA, "spent 20 on shop two"); before = live()
r = send(A_WA, "clear out today's expenses")
check("several deletes the user didn't name one by one wait for a yes", live() == before and "Delete these 2 expenses" in r, f"{live()} {r}")
send(A_WA, "cancel")

send(A_WA, "spent 900 on uber yesterday")
check("the day in an expense is its date, not part of the name", psql(f"SELECT counterparty||':'||((now() AT TIME ZONE 'Asia/Karachi')::date - occurred_on) FROM transactions WHERE user_id='{A}' AND counterparty ILIKE 'uber%'") == "uber:1")

ahmed = psql(f"INSERT INTO transactions(user_id,type,status,amount_minor,currency,occurred_on,counterparty,source) VALUES ('{A}','expense','posted',435000,'PKR',current_date,'AHMED CASH & CARRY (PVT) LTD.','whatsapp') RETURNING id").split()[0]
psql(f"INSERT INTO transaction_items(user_id,transaction_id,description,total_minor) VALUES ('{A}','{ahmed}','Basmati rice',220000)")
r = send(A_WA, "how much at ahmad cash n cary")
check("a misspelt shop is found, with its items", "4,350.00" in r and "Basmati rice" in r, r)
send(A_WA, "delete the ahmad cash and cary expense")
check("a guessed name is offered, not deleted", psql(f"SELECT deleted_at IS NULL FROM transactions WHERE id='{ahmed}'") == "t")
send(A_WA, "yes")
check("yes deletes the offered one", psql(f"SELECT deleted_at IS NULL FROM transactions WHERE id='{ahmed}'") == "f")

# A list with no word on what it is: the server asks, and each answer does what it says.
LIST = "1. Bathroom tiles\n2. Cleaner\n3. soap\n4. medicine\n5. toothpaste"
notes = lambda: psql(f"SELECT coalesce(string_agg(coalesce(title,'-')||'='||replace(content, E'\\n', '/'), '|' ORDER BY created_at), '') FROM notes WHERE user_id='{B_}' AND deleted_at IS NULL")
tasks = lambda: psql(f"SELECT count(*) FROM tasks WHERE user_id='{B_}' AND deleted_at IS NULL")
spent = lambda: psql(f"SELECT coalesce(string_agg(counterparty||'='||amount_minor, '|' ORDER BY created_at, counterparty), '') FROM transactions WHERE user_id='{B_}' AND deleted_at IS NULL")
B_ = users["b"]; send(B_WA, "spent 700 on rent"); base = spent()
r = send(B_WA, LIST)
check("a bare list after an expense asks what to save it as", "list of 5 things" in r and "note" in r and "document" in r and "expense" in r and spent() == base and notes() == "", r)
r = send(B_WA, "yes")
check("an unclear answer asks again", "list of 5 things" in r and notes() == "", r)
r = send(B_WA, "1 Home shopping")
check("1 saves the whole list as a named note", notes() == "Home shopping=" + LIST.replace("\n", "/"), f"{notes()} {r}")
send(B_WA, "undo"); check("undo removes that note", notes() == "", notes())
send(B_WA, LIST); r = send(B_WA, "as a document")
check("it can be kept as a document", psql(f"SELECT mime_type FROM documents WHERE user_id='{B_}' AND deleted_at IS NULL") == "text/plain" and "to your documents" in r, r)
send(B_WA, LIST); r = send(B_WA, "4")
check("each line becomes a task", tasks() == "5", f"{tasks()} {r}")
send(B_WA, LIST); r = send(B_WA, "3")
check("an expense asks for the price and saves nothing yet", "How much" in r and spent() == base, r)
r = send(B_WA, "tiles 3000, soap 200")
check("prices are saved under the right items", spent() == base + "|Bathroom tiles=300000|soap=20000", f"{spent()} {r}")
send(B_WA, "undo"); send(B_WA, LIST); send(B_WA, "expense"); r = send(B_WA, "it was 4500")
check("a total is one expense, not a correction of an older one", spent() == base + "|Bathroom tiles, Cleaner, soap, medicine, toothpaste=450000", f"{spent()} {r}")
send(B_WA, LIST); send(B_WA, "5"); r = send(B_WA, "1")
check("declined: nothing is saved, and a later number does nothing", notes() == "", f"{notes()} {r}")
send(B_WA, "", png(60)); send(B_WA, LIST); r = send(B_WA, "1")
check("a number answers the list, not a photo sent before it", "Bathroom tiles" in notes() and psql(f"SELECT count(*) FROM documents WHERE user_id='{B_}' AND deleted_at IS NULL") == "1", f"{notes()} {r}")
send(B_WA, LIST); r = send(B_WA, "spent 50 on tea")
check("a new message after the question is handled normally", spent().endswith("|tea=5000"), f"{spent()} {r}")

# A photo saved without a name is titled "Photo", a word that is otherwise ignored when looking for a record.
psql(f"UPDATE documents SET deleted_at = now() WHERE user_id='{B_}'")
for title in ("Mom Id front", "Photo"): psql(f"INSERT INTO documents(user_id,storage_key,filename,title,mime_type,size_bytes,sha256,status,document_type,analysis_status) VALUES ('{B_}','x/{title}','Photo','{title}','image/jpeg',10,md5('{title}')||md5('x'),'ready','id','done')")
bdocs = lambda: psql(f"SELECT string_agg(title, ',' ORDER BY title) FROM documents WHERE user_id='{B_}' AND deleted_at IS NULL")
r = send(B_WA, "change document name Photo (ID) - Added on 2026-12-23 to Mom id back")
check("a document named only Photo is renamed from its list line", bdocs() == "Mom id back,Mom Id front", f"{bdocs()} {r}")
send(B_WA, "undo"); r = send(B_WA, "rename the photo to Mom id back")
check("the photo, without its type, is offered first", bdocs() == "Mom Id front,Photo" and "Did you mean" in r, f"{bdocs()} {r}")
r = send(B_WA, "yes"); check("yes renames it", bdocs() == "Mom id back,Mom Id front", f"{bdocs()} {r}")
send(B_WA, "undo"); r = send(B_WA, "rename my document to Passport")
check("no name at all still asks which one", bdocs() == "Mom Id front,Photo" and "which document you mean" in r, f"{bdocs()} {r}")

psql(f"INSERT INTO notes(user_id,title,content) VALUES ('{B_}','Note','abc')")
r = send(B_WA, "delete note called Note")
check("a name made of common words gets an answer and doesn't hold up later messages", "Note" in r, r)
send(B_WA, "cancel"); send(B_WA, "spent 90 on parking"); before = spent()
send(B_WA, LIST); send(B_WA, "2 Shopping"); r = send(B_WA, "undo")
check("undo removes the document just saved, not the expense before it", "Shopping" not in bdocs() and spent() == before, f"{bdocs()} {spent()} {r}")
send(B_WA, "save electricity meter", png(77)); saved = bdocs(); r = send(B_WA, "undo")
check("undo removes a photo just saved as a document", "lectricity meter" in saved and "lectricity meter" not in bdocs() and spent() == before, f"{saved} -> {bdocs()} {r}")
r = send(B_WA, "delete all expenses except today")
check("delete all ... except is never read as only those", spent() == before and "haven't deleted" in r, f"{spent()} {r}")

# The same bank alert pasted twice asks first; anything new in the message is still saved.
psql(f"UPDATE transactions SET deleted_at = now() WHERE user_id='{B_}'")
bank = lambda: psql(f"SELECT coalesce(string_agg(counterparty||'='||amount_minor||'@'||occurred_on, ',' ORDER BY created_at), '') FROM transactions WHERE user_id='{B_}' AND deleted_at IS NULL")
one = "CLIVE LAHORE=107840@2026-12-18"; atm = "HBL GULBERG=300000@2026-12-17"
r = send(B_WA, CLIVE); check("a bank alert is saved", bank() == one, f"{bank()} {r}")
r = send(B_WA, CLIVE); check("the same alert again asks and saves nothing", bank() == one and "already saved" in r and "add it again?" in r, f"{bank()} {r}")
r = send(B_WA, "no"); check("no leaves it saved once", bank() == one, f"{bank()} {r}")
send(B_WA, "Fwd:  " + CLIVE.lower().replace(" at ", "\n at ")); r = send(B_WA, "yes")
check("yes adds it again with the same date and amount", bank() == f"{one},{one}", f"{bank()} {r}")
r = send(B_WA, "undo"); check("undo takes back only the second one", bank() == one, f"{bank()} {r}")
r = send(B_WA, f"{CLIVE}\n{ATM}"); check("a new alert next to a repeated one is saved", bank() == f"{one},{atm}" and "left it out" in r, f"{bank()} {r}")
r = send(B_WA, ATM); check("an alert first pasted with others is recognised on its own", bank() == f"{one},{atm}" and "HBL GULBERG" in r and "add it again?" in r, f"{bank()} {r}")
r = send(B_WA, CLIVE.replace("351545", "351546")); check("the same shop and amount with another reference is a new expense", bank() == f"{one},{atm},{one}", f"{bank()} {r}")
psql(f"UPDATE transactions SET deleted_at = now() WHERE user_id='{B_}'")
r = send(B_WA, CLIVE); check("an alert whose expense was deleted is saved without asking", bank() == one, f"{bank()} {r}")
send(B_WA, PAY); before = bank(); r = send(B_WA, PAY)
check("a repeated income alert asks too", bank() == before and "Salary=9000000@2026-12-01" in before and "add it again?" in r, f"{bank()} {r}")
r = send(B_WA, "add it again"); check("add it again also means yes", bank() == f"{before},Salary=9000000@2026-12-01", f"{bank()} {r}")
send(B_WA, "spent 70 on tea"); r = send(B_WA, "spent 70 on tea")
check("typing the same expense twice never asks", bank().count("7000@") == 2, f"{bank()} {r}")
r = send(A_WA, CLIVE); check("another user's alert is not a repeat", "already saved" not in r and "CLIVE" in r, r)

print(f"\n{'ALL PASS' if fails[0] == 0 else str(fails[0]) + ' FAILED'}")
