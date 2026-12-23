"""Live audit with the real model. Usage: live.py DB section..."""
import base64, json, os, subprocess, sys, threading, time, urllib.request, zlib, struct
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
DB = sys.argv[1]; B = "http://localhost:4000/api/v1"; S = os.path.dirname(os.path.abspath(__file__)); texts = []
class Graph(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        if not self.path.endswith("/media"):
            b = json.loads(raw); texts.append(b["text"]["body"] if b.get("type") == "text" else f"[sent {b.get('type')}]")
        out = json.dumps({"id": "media.1", "messages": [{"id": f"wamid.L{time.time_ns()}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
threading.Thread(target=ThreadingHTTPServer(("localhost", 4010), Graph).serve_forever, daemon=True).start()
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d",DB,"-At","-c",q],capture_output=True,text=True).stdout.strip()
def png(seed):
    def chunk(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00" + bytes([seed, 7, 9]))) + chunk(b"IEND", b"")
n = [0]
def send(text, image=None):
    n[0] += 1; mid = f"la.{time.time_ns()}"; t0 = len(texts)
    body = {"from": WA, "id": mid, **({"text": text} if text else {})}
    if image: body["image_base64"] = base64.b64encode(image).decode()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps(body).encode(), {"content-type": "application/json"}), timeout=20)
    for _ in range(300):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.2)
    else: print("    !! TIMED OUT")
    time.sleep(0.5); out = "\n".join(texts[t0:])
    print(f">>> {text}{' [photo]' if image else ''}\n" + "\n".join("    " + l for l in out.splitlines() if l.strip()), flush=True)
    return out
def state():
    print("  == notes: " + psql(f"SELECT string_agg(coalesce(title,'-')||': '||replace(left(content,400),E'\\n',' / '), ' | ' ORDER BY created_at) FROM notes WHERE user_id='{U}' AND deleted_at IS NULL"))
    print("  == docs:  " + psql(f"SELECT string_agg(coalesce(title,filename)||' exp '||coalesce(expiry_date::text,'-'), ' | ' ORDER BY created_at) FROM documents WHERE user_id='{U}' AND deleted_at IS NULL"))
    print("  == money: " + psql(f"SELECT string_agg(coalesce(t.counterparty,'-')||'='||amount_minor/100||' '||coalesce(c.name,'-')||' '||occurred_on, ' | ' ORDER BY t.created_at) FROM transactions t LEFT JOIN categories c ON c.id=t.category_id WHERE t.user_id='{U}' AND t.deleted_at IS NULL"), flush=True)
env = {**os.environ, "DATABASE_URL": os.environ["TEST_BASE"] + "/" + DB}
for k, sec in enumerate(sys.argv[2:]):
    WA = f"9230012346{int(time.time()) % 100:02d}"; tag = f"live-{sec}-{time.time_ns()}"
    psql(f"INSERT INTO users(google_sub,email,name,timezone) VALUES ('{tag}','{tag}@x.com','L','Asia/Karachi')")
    U = psql(f"SELECT id FROM users WHERE google_sub='{tag}'")
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", U, WA], check=True, env=env)
    for c in ("Food", "Groceries", "Transport", "Health", "Other"): psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{U}','{c}','expense','system')")
    print(f"\n######## {sec}", flush=True)
    if sec == "notes":
        send("Save as notes for dieting", open(f"{S}/diet.png", "rb").read()); send("What total notes do i have")
        for t in ["note: buy protein powder and oats", "save a note called gym timings: mon wed fri 7pm", "show my notes", "what does my dieting note say?",
                  "add 'drink 3 litres of water' to my dieting note", "rename the gym timings note to Gym schedule", "change the gym schedule note to: tue thu sat 6pm",
                  "delete the protein powder note", "undo"]: send(t)
    if sec == "docs":
        # The screenshot case: two documents with the same name and a type shown in the list.
        for i, t in enumerate(["save Bashir Sons Pharmacy Receipt", "save Bashir Sons Pharmacy Receipt", "save ID front", "save tile bill document"]): send(t, png(41 + i))
        time.sleep(1); psql(f"UPDATE documents SET analysis_status='done', document_type=CASE WHEN title ILIKE 'id%' THEN 'id' ELSE 'invoice' END WHERE user_id='{U}'")
        lst = send("show my documents")
        line = next((l.split(". ", 1)[1] for l in lst.splitlines() if "Bashir" in l and ". " in l), "Bashir Sons Pharmacy Receipt (Invoice) - Added on 2026-12-14")
        send("delete " + line); send("1"); send("show my documents")
        for t in ["delete Bashir Sons Pharmacy Receipt (Invoice)", "from documents", "undo", "rename ID front to CNIC front", "set the CNIC front expiry to 5 march 2031", "delete the tile bill", "bring back the tile bill", "send me my CNIC front"]: send(t)
    if sec == "photo":
        # Screenshot 23 Dec: a document with our own default name "Photo", renamed by copying its list line.
        for title in ("Mom Id front", "Photo"): psql(f"INSERT INTO documents(user_id,storage_key,filename,title,mime_type,size_bytes,sha256,status,document_type,analysis_status) VALUES ('{U}','x/{tag}/{title}','Photo','{title}','image/jpeg',10,md5('{title}')||md5('{tag}'),'ready','id','done')")
        today = psql("SELECT (now() AT TIME ZONE 'Asia/Karachi')::date")
        for t in ["list all documents", f"change document name Photo (ID) - Added on {today} to Mom id back", "undo", "rename Photo (ID) to Mom id back", "undo", "rename the document Photo to Mom id back", "yes", "rename my document to Passport"]: send(t)
    if sec == "money":
        for t in ["spent 1200 on groceries at imtiaz", "paid 450 for uber yesterday", "lunch 800 at cafe flo", "how much did i spend this week?", "show my expenses", "change imtiaz to 1500",
                  "the uber was actually 550", "move cafe flo to food category", "delete the uber expense", "undo", "rename imtiaz to Imtiaz Super Market", "spent 100 on tea", "spent 200 on samosa", "delete all expenses from today", "yes", "undo"]: send(t)
    if sec == "shop":
        import datetime; y = (datetime.date.today() - datetime.timedelta(days=1)).isoformat(); old = (datetime.date.today() - datetime.timedelta(days=9)).isoformat()
        def tx(name, amt, day, status="posted", items=()):
            i = psql(f"INSERT INTO transactions(user_id,type,amount_minor,currency,occurred_on,counterparty,status,source) VALUES ('{U}','expense',{amt*100},'PKR','{day}','{name}','{status}','whatsapp') RETURNING id").split()[0]
            for d, q, t in items: psql(f"INSERT INTO transaction_items(user_id,transaction_id,description,quantity,total_minor) VALUES ('{U}','{i}','{d}',{q},{t*100})")
        tx("AHMED CASH & CARRY (PVT) LTD.", 4350, y, items=[("Basmati rice 5kg", 1, 2200), ("Cooking oil", 2, 1500), ("Eggs dozen", 1, 650)])
        tx("Al-Fatah", 900, old); tx("KFC", 1800, y, "pending_review"); tx("Metro", 100, y)
        for t in (["how much did i spend at kfc yesterday?"] if os.environ.get("KFC") else ["how much I did spent on ahmed cash and carry yesterday and on which items", "how much did i spend at ahmad cash n cary this month?", "what did i buy from ahmed cash and carry", "how much did i spend at alfatah yesterday",
                  "how much did i spend at kfc yesterday?", "how much did i spend at naheed this month?", "change ahmad cash and cary to 4400", "yes", "delete the al fatah expense", "delete metroo expense", "yes", "show my biggest expense this month"]): send(t)
    if sec == "dir":
        for t in ["PKR 2,500.00 sent to M.ARMAN PK14TMFBxx093 as RAAST payment from your AC# xxx2606 of KH E JINNAH BR LHR on 21-Dec-2026 at 22:56 TID:468398.",
                  "PKR 50,000.00 received from ACME LTD in your AC# xxx2606 on 21-Dec-2026 at 10:01 TID:468001.",
                  "Expense\nPKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 (KH E JINNAH BR LHR) on 21-Dec-2026 at 16:08 TID:351545",
                  "PKR 700.00 sent to ALI RAZA as RAAST payment from your AC# xxx2606 on 21-Dec-2026 at 23:10 TID:468500.", "got 9000 from freelance work"]: send(t)
        print("  == kinds: " + psql(f"SELECT string_agg(type||' '||coalesce(counterparty,'-')||'='||amount_minor/100, ' | ' ORDER BY created_at) FROM transactions WHERE user_id='{U}' AND deleted_at IS NULL"))
    if sec == "sms":
        sms = "PKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 (KH E JINNAH BR LHR) on 18-Dec-2026 at 16:08 TID:351545"
        for t in ["Expense\nPKR 2,719.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 (KH E JINNAH BR LHR) on 18-Dec-2026 at 15:02 TID:351001",
                  "Expense\n" + sms, "Expense\nExpense\n" + sms, sms, "Expense\nPKR 1,078.40 charged at CLIVE LAHORE for card used, from A/C xxx2606 (KH E JINNAH BR LHR) on 18-Dec-2026 at 16:08 TID:351545"]: send(t)
        state()
    if sec == "bare":
        L = "1. Bathroom tiles\n2. Cleaner\n3. soap\n4. medicine\n5. toothpaste"
        for t in ["spent 45000 on rent on 7 december", L, "1 Home shopping", "Bathroom tiles", "note", "the wifi password at the office is tiger lily", "2", "milk, eggs, bread and butter", "3", "850",
                  "lunch 800 at cafe flo", "i bought tiles", "3000", "call the dentist tomorrow 5pm", "things to pack: charger, socks, passport", "4", "Ali's birthday is on 5 march", "cancel", "thanks", "add soap to my home shopping note", "what are my notes?", "1. tiles 3000\n2. soap 200"]: send(t)
    state()
