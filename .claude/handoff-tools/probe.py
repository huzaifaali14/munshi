"""probe.py DB [scenario...]: parallel scripted chats with the real model, one throwaway user per scenario. Test stack only (env.sh)."""
import collections, datetime, json, os, subprocess, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
assert os.environ.get("COMPOSE_PROJECT_NAME") == "munshitest", "load env.sh first"
DB = sys.argv[1]; B = "http://localhost:4000/api/v1"; sent = collections.defaultdict(list)
class Graph(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        if not self.path.endswith("/media"):
            b = json.loads(raw); t = b.get("type")
            if t == "text": sent[b["to"].lstrip("+")].append(b["text"]["body"])
            elif t in ("document", "image"): sent[b["to"].lstrip("+")].append(f"[FILE {b[t].get('filename') or b[t].get('caption')}]")
        out = json.dumps({"id": "m1", "messages": [{"id": f"wamid.P{time.time_ns()}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
threading.Thread(target=ThreadingHTTPServer(("localhost", 4010), Graph).serve_forever, daemon=True).start()
def psql(q):
    r = subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d",DB,"-Atq","-v","ON_ERROR_STOP=1","-c",q],capture_output=True,text=True)
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()
TODAY = datetime.date.fromisoformat(psql("SELECT (now() AT TIME ZONE 'Asia/Karachi')::date")); D = lambda n: (TODAY - datetime.timedelta(days=n)).isoformat()
def tx(n, amt, days, type="expense"): return f"INSERT INTO transactions(user_id,type,amount_minor,currency,occurred_on,counterparty,status,source) VALUES ('$U','{type}',{amt*100},'PKR','{D(days)}','{n}','posted','whatsapp');"
def doc(t, ty="id", f="Photo"): return f"INSERT INTO documents(user_id,storage_key,filename,title,mime_type,size_bytes,sha256,status,document_type,analysis_status) VALUES ('$U','x','{f}','{t}','image/jpeg',10,md5(random()::text)||md5(random()::text),'ready','{ty}','done');"
def note(t, c): return f"INSERT INTO notes(user_id,title,content) VALUES ('$U','{t}','{c}');"
def task(t): return f"INSERT INTO tasks(user_id,title) VALUES ('$U','{t}');"
S = {
 "tasks": (task("Buy cement") + task("Call the bank"), ["tasks", "todo list", "tasks for today", "my tasks", "mark buy cement as done", "tick off call the bank", "undo"]),
 "remind": ("", ["remind me on 28 december at 5pm to call the dentist", "remind me to pay the fee on jan 5 at 10am", "remind me day after tomorrow at 9am to water plants", "remind me tomorrow morning to buy milk", "remind me to buy milk at imtiaz tomorrow 6pm", "remind me in an hour to check the oven", "remind me next week to renew insurance", "show my reminders"]),
 "remind2": ("", ["add task submit report by 30 december", "remind me every monday 9am to send invoices", "remind me at 11:30 pm to sleep", "move the submit report task to 2 january", "remind me to call ali tomorrow at 5", "pm", "delete the call ali reminder", "show my reminders"]),
 "docs": (doc("Photo") + doc("Mom Id front") + doc("Tile Bill", "invoice") + doc("Tile Bill", "invoice"), ["show my documents", f"send me Photo (ID) - Added on {D(0)}", "send photo", f"send Mom Id front - Added on {D(0)}", "send me tile bill", "1", "find my mom id", "search tile bill", "delete photo", "yes"]),
 "docs2": (doc("File", "contract") + doc("Document", "invoice") + doc("Passport", "id"), ["rename Document (Invoice) to Fridge invoice", "send me the file", "delete the File (Contract)", "undo", "rename the second document to Lease", "what is my passport expiry", "set passport expiry to 5 march 2031", "which documents expire soon?"]),
 "bulk": (tx("KFC", 500, 7) + tx("Uber", 300, 7) + tx("Rent", 900, 40) + tx("Tea", 50, 0) + tx("Metro", 100, 1), ["delete all expenses except today", "cancel", "delete all expenses from last week at kfc", "cancel", "delete all expenses from november", "cancel", "delete all kfc expenses", "undo", "how much did i spend in november", "summary last month", "biggest expense in november"]),
 "undo": (tx("Rent", 900, 3), ["spent 500 on lunch", "1. tiles\n2. soap\n3. nails", "2 Shopping", "undo", "show my documents", "show my expenses", "undo that", "undo please"]),
 "copyline": (tx("Cafe Flo", 800, 2) + tx("Cafe Flo", 650, 5) + note("Gym timings", "mon wed fri 7pm") + note("Note", "random text"), ["show my expenses", f"delete Cafe Flo · PKR 800.00 · {D(2)}", "undo", f"change Cafe Flo - PKR 650 ({D(5)}) to 700", "show my notes", "rename Note to Ideas", "change the gym note to tue thu 6pm", "delete Gym timings - mon wed fri 7pm", "delete the last expense"]),
 "money": (tx("Salary", 250000, 3, "income") + tx("Uber", 300, 1), ["spent 1.5k on shoes", "500 lunch", "lunch 500", "paid ali 2000", "got 2 new shirts for 3000", "received 5000 from ahmed", "ahmed sent me 700", "actually 800", "change salary to 260000", "delete salary", "move uber to food", "change the uber date to 3 days ago"]),
 "bank": ("", ["PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545", "PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545", "Dear Customer, Rs. 3,000 has been withdrawn from ATM HBL GULBERG on 17-Dec-2026", "Your account has been credited with PKR 90,000 salary on 01-Dec-2026", "OTP for your transaction of PKR 4,500 is 123456. Do not share.", "show my expenses"]),
 "dup": ("", ["PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545", "PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545", "yes", "undo", "[18/12/2026, 4:08 PM] HBL: PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 on 18-Dec-2026 at 16:08 TID:351545\n[18/12/2026, 5:10 PM] HBL: PKR 640 charged at KFC DHA for card used, from A/C xxx2606 on 18-Dec-2026 at 17:10 TID:351999", "PKR 640 charged at KFC DHA for card used, from A/C xxx2606 on 18-Dec-2026 at 17:10 TID:351999", "no", "PKR 640 charged at KFC DHA for card used, from A/C xxx2606 on 18-Dec-2026 at 17:10 TID:352777", "show my expenses"]),
 "dup2": ("", ["PKR 2,500.00 sent to M.ARMAN from your AC 1234 via Raast on 20-Dec-2026 TID:9911\nPKR 700 charged at SHELL from card 2606 on 20-Dec-2026 TID:9912", "PKR 700 charged at SHELL from card 2606 on 20-Dec-2026 TID:9912", "it's a different one", "Your account has been credited with PKR 90,000 salary on 01-Dec-2026", "Your account has been credited with PKR 90,000 salary on 01-Dec-2026", "delete this: PKR 700 charged at SHELL from card 2606 on 20-Dec-2026 TID:9912", "PKR 55 charged at TEA HUT from card 2606 on 21-Dec-2026 TID:1\nPKR 55 charged at TEA HUT from card 2606 on 21-Dec-2026 TID:1", "show my expenses"]),
 "notes": (note("Note", "abc") + note("Diet", "eggs"), ["notes", "note", "note: call the plumber", "show me the plumber note", "add oats to diet note", "remove eggs from diet note", "delete note called Note", "find plumber", "what did i save today", "delete the plumber note"]),
 "pending": ("", ["remind me to call ali tomorrow at 5", "spent 20 on tea", "remind me to call mom", "tomorrow evening", "remind me next week to renew insurance", "28 december 3pm", "remind me every morning to take medicine", "show my reminders"]),
 "undodoc": (doc("Photo") + doc("Lease", "contract"), ["spent 500 on lunch", "send me my lease", "undo", "spent 90 on tea", "1. tiles\n2. soap\n3. nails", "2 Shopping", "undo please", "show my documents", "undo that", "show my expenses"]),
 "r1": (task("Buy cement"), ["tasks for today", "my tasks", "expenses this week", "task buy nails tomorrow", "what's due tomorrow", "buy cement is done", "add a task to call the bank on 2 january", "change buy nails to buy screws", "delete buy screws task", "undo"]),
 "r2": (doc("Photo"), ["delete photo", "yes", "undo", "send my photo", "kal 1200 grocery pe kharch kiye", "parson 300 rickshaw", "spent 400 on fuel day before yesterday", "spent 250 on tea on 20 december", "paid 1,500 electricity bill on 5 dec", "show my expenses"]),
 "r3": (tx("Uber", 300, 1) + tx("Uber Eats", 900, 2) + tx("Expense", 100, 0), ["change the uber date to 3 days ago", "1", "delete uber", "cancel", "delete Expense", "uber eats was 950", "rename uber eats to foodpanda", "how much did i spend on uber", "spent 200", "put it under transport"]),
 "r4": (note("Passwords", "wifi tiger") + note(None and "" or "List", "milk"), ["what's my wifi password", "add eggs to List", "show List", "rename the List note to Groceries", "delete passwords note", "bring back passwords", "save note: meeting at 5pm with ali", "note that rent is due on 5th", "search ali"]),
 "r5": ("", ["remind me to pay rent on the 5th", "cancel", "remind me 10 minutes before 5pm to leave", "cancel", "remind me to take medicine at 9pm daily", "remind me on friday to submit form", "change the submit form reminder to saturday 10am", "cancel the submit form reminder", "remind me about ali's birthday on 5 march", "set a reminder for 1 jan 8am gym"]),
 "r6": (note("Passwords", "wifi tiger") + task("Buy cement"), ["what's my wifi password", "task buy nails tomorrow", "what's due tomorrow", "remind me to pay rent on the 5th", "parson 300 rickshaw", "spent 200 on taxi", "put it under transport", "undo", "show tasks due next week", "delete note called Passwords"]),
 "misc": ("", ["hi", "what can you do", "how do i delete an expense", "delete everything", "list all documents", "list my todos", "show expenses for 20 december", "thanks", "todos", "help me", "convert 100 usd to pkr"]),
 "urdu": ("", ["aaj 500 ka petrol dalwaya", "kal 1200 grocery pe kharch kiye", "kal shaam 5 baje ammi ko call karna yaad dilana", "mere kharche dikhao", "petrol wala delete kar do", "undo"]),
}
def run(k_name):
    k, name = k_name; setup, msgs = S[name]; WA = f"92300{int(time.time()) % 100000:05d}{k:02d}"; tag = f"probe-{name}-{time.time_ns()}"
    U = psql(f"INSERT INTO users(google_sub,email,name,timezone) VALUES ('{tag}','{tag}@x.com','L','Asia/Karachi') RETURNING id")
    subprocess.run(["pnpm","--filter","@munshi/api","--silent","wa:link",U,WA],check=True,env={**os.environ,"DATABASE_URL":os.environ["TEST_BASE"]+"/"+DB})
    psql("".join(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{U}','{c}','expense','system');" for c in ("Food","Groceries","Transport","Health","Other")) + setup.replace("$U", U))
    out = [f"\n######## {name}"]
    for m in msgs:
        mid = f"p.{time.time_ns()}"; n = len(sent[WA])
        urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps({"from": WA, "id": mid, "text": m}).encode(), {"content-type": "application/json"}))
        end = time.time() + 60; st = ""
        while time.time() < end:
            st = psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'")
            if st not in ("received", "processing", ""): break
            time.sleep(0.4)
        for _ in range(20):
            if len(sent[WA]) > n: break
            time.sleep(0.1)
        time.sleep(0.3)
        out.append(f">>> {m}" + ("" if st == "done" else f"   [{st}]")); out += ["    " + l for t in sent[WA][n:] for l in t.splitlines() if l.strip()]
    out.append("  == tx: " + psql(f"SELECT string_agg(type||' '||coalesce(counterparty,'-')||'='||amount_minor/100||' '||occurred_on||' '||coalesce(c.name,'-'),' | ' ORDER BY t.created_at) FROM transactions t LEFT JOIN categories c ON c.id=t.category_id WHERE t.user_id='{U}' AND t.deleted_at IS NULL"))
    out.append("  == docs: " + psql(f"SELECT string_agg(coalesce(title,filename)||' '||coalesce(expiry_date::text,''),' | ') FROM documents WHERE user_id='{U}' AND deleted_at IS NULL") + "  notes: " + psql(f"SELECT string_agg(coalesce(title,'-')||': '||content,' | ') FROM notes WHERE user_id='{U}' AND deleted_at IS NULL"))
    out.append("  == tasks: " + psql(f"SELECT string_agg(title||' '||status||' '||coalesce((due_at at time zone 'Asia/Karachi')::text,''),' | ') FROM tasks WHERE user_id='{U}' AND deleted_at IS NULL") + "  reminders: " + psql(f"SELECT string_agg(title||' @ '||(scheduled_at at time zone 'Asia/Karachi')::text||' '||status||coalesce(' '||recurrence_rule,''),' | ') FROM reminders WHERE user_id='{U}'"))
    return "\n".join(out)
names = sys.argv[2:] or list(S)
def safe(x):
    try: return run(x)
    except Exception as e: return f"\n######## {x[1]} ERROR {e}"
with ThreadPoolExecutor(6) as ex:
    for r in ex.map(safe, enumerate(names)): print(r, flush=True)
