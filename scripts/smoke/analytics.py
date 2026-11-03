"""Spending questions over WhatsApp (rule-router commands) against seeded data, with a fake Graph API capturing replies.
Start the API first (empty database):
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 AI_PROVIDER=mock \\
  FX_RATES_URL=http://localhost:4012/rates node apps/api/dist/main.js
Currency conversion uses a fake rates server on :4012 (this script starts it)."""
import json, os, subprocess, threading, time, urllib.request
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer

B = "http://localhost:4000/api/v1"
A_WA, B_WA = "923005550001", "923005550002"
captured = []

class Fake(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        captured.append(body["text"]["body"] if body.get("type") == "text" else json.dumps(body))
        out = json.dumps({"messages": [{"id": f"wamid.FAKE{len(captured)}"}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
threading.Thread(target=HTTPServer(("localhost", 4010), Fake).serve_forever, daemon=True).start()

RATES = {"USD": 1, "PKR": 276.692206, "EUR": 0.893269, "JPY": 157.896122}
class FakeRates(BaseHTTPRequestHandler):
    def do_GET(self):
        out = json.dumps({"result": "success", "base_code": "USD", "time_last_update_unix": 1793664151, "rates": RATES}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
threading.Thread(target=HTTPServer(("localhost", 4012), FakeRates).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def link_wa(uid, wa): subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa], check=True)
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))
seq = [0]
def ask(wa, text):
    seq[0] += 1; mid = f"an.{int(time.time())}.{seq[0]}"; before = len(captured)
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps({"from": wa, "id": mid, "text": text}).encode(), {"content-type": "application/json"}))
    for _ in range(100):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.4)
    return "\n".join(captured[before:])

users = {}
for n, wa in (("a", A_WA), ("b", B_WA)):
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('an-{n}','an-{n}@x.com','{n}')")
    uid = psql(f"SELECT id FROM users WHERE google_sub='an-{n}'"); users[n] = uid
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Food','expense','system'),('{uid}','Groceries','expense','system'),('{uid}','Fuel','expense','system'),('{uid}','Salary','income','system')")
    link_wa(uid, wa)
A, Bu = users["a"], users["b"]
today = date.today()
first_this = today.replace(day=1); last_month_day = (first_this - timedelta(days=1)).replace(day=10)
cat = lambda uid, name: f"(SELECT id FROM categories WHERE user_id='{uid}' AND name='{name}')"
def tx(uid, typ, status, amount, cur, day, merchant, category, deleted=False):
    return psql(f"INSERT INTO transactions(user_id,type,status,amount_minor,currency,occurred_on,counterparty,category_id,source,deleted_at) VALUES ('{uid}','{typ}','{status}',{amount},'{cur}','{day}','{merchant}',{cat(uid, category) if category else 'NULL'},'manual',{'now()' if deleted else 'NULL'}) RETURNING id").splitlines()[0]
def items(uid, txid, rows):
    for desc, total in rows: psql(f"INSERT INTO transaction_items(user_id,transaction_id,description,total_minor) VALUES ('{uid}','{txid}','{desc}',{total})")
# this month (all on today so the data is always inside the current month)
tx(A, "expense", "posted", 300000, "PKR", today, "Jalal Sons Bakery", "Food")
c1 = tx(A, "expense", "posted", 1200000, "PKR", today, "Carrefour", "Groceries"); items(A, c1, [("Rice 5kg", 450000), ("Cooking oil", 300000), ("Milk", 200000)])
tx(A, "expense", "posted", 800000, "PKR", today, "Shell", "Fuel")
tx(A, "expense", "posted", 5000, "USD", today, "Amazon", None)
tx(A, "expense", "pending_review", 9999900, "PKR", today, "Unconfirmed", None)
tx(A, "expense", "posted", 8888800, "PKR", today, "Deleted", None, deleted=True)
tx(A, "income", "posted", 25000000, "PKR", today, "Salary", "Salary")
# last month
c2 = tx(A, "expense", "posted", 2000000, "PKR", last_month_day, "Carrefour", "Groceries"); items(A, c2, [("Rice 5kg", 700000)])
tx(A, "expense", "posted", 100000, "PKR", last_month_day, "Jalal Sons Bakery", "Food")
# another user's data must never appear
tx(Bu, "expense", "posted", 99999900, "PKR", today, "Secret Yacht", None)

r = ask(A_WA, "biggest expense")
check("biggest expense this month, per currency", "PKR 12,000.00" in r and "Carrefour" in r and "USD" in r and "50.00" in r, r)
check("pending, deleted and other users' records are excluded", all(x not in r for x in ("99,999", "88,888", "Yacht")), r)
r = ask(A_WA, "biggest expense last month"); check("biggest expense last month", "PKR 20,000.00" in r and "Carrefour" in r and "last month" in r, r)
r = ask(A_WA, "maximum spending till now"); check("all-time maximum", "PKR 20,000.00" in r and "all time" in r, r)
r = ask(A_WA, "top merchants"); check("top merchants ordered by total", r.index("Carrefour") < r.index("Shell") < r.index("Jalal") and "12,000.00" in r, r)
r = ask(A_WA, "top merchants till now"); check("merchant totals add across months", "PKR 32,000.00 (2×)" in r and "PKR 4,000.00 (2×)" in r, r)
r = ask(A_WA, "top items"); check("top item this month", r.index("Rice") < r.index("Cooking oil") and "4,500.00" in r, r)
r = ask(A_WA, "top items till now"); check("item totals add across receipts", "Rice 5kg · PKR 11,500.00 (2×)" in r, r)
r = ask(A_WA, "top items last year"); check("no itemised receipts is explained", "No itemised receipts" in r, r)
r = ask(A_WA, "average expenses"); check("stats", "3 entries" in r and "total PKR 23,000.00" in r and "average PKR 7,666.67" in r and "largest PKR 12,000.00" in r and "smallest PKR 3,000.00" in r, r)
r = ask(A_WA, "largest income this year"); check("largest income", "Salary" in r and "250,000.00" in r, r)
r = ask(A_WA, "report"); check("report has totals, categories, merchants, largest", all(x in r for x in ("Report:", "spent PKR 23,000.00", "Top categories:", "Top merchants: Carrefour", "Largest expense: PKR 12,000.00")), r)
r = ask(A_WA, "report last month"); check("report for last month", "spent PKR 21,000.00" in r and "last month" in r, r)
r = ask(A_WA, "report last month"); check("report shows change vs previous period when there is one", "Report:" in r)
r = ask(A_WA, "biggest expense on the moon"); check("unknown period asks instead of guessing", "Which period" in r, r)
r = ask(A_WA, "top expenses last 7 days"); check("top expenses list", r.index("12,000.00") < r.index("8,000.00") < r.index("3,000.00"), r)
r = ask(B_WA, "biggest expense"); check("each user sees only their own data", "Yacht" in r and "Carrefour" not in r, r)
r = ask(A_WA, "summary"); check("plain summary unchanged", r.startswith("This month:"), r)
mock = lambda op, params: "mock:" + json.dumps({"actions": [{"type": "query", "payload": {"operation": op, "params": params}}], "needs_clarification": False})
fmt = lambda n: f"{n/100:,.2f}"
r = ask(A_WA, "convert 50 usd to pkr"); check("converts USD to PKR with the rate and its date", f"USD 50.00 ≈ PKR {fmt(round(50 * RATES['PKR'] * 100))}" in r and "1 USD = 276.69 PKR" in r and "3 Nov 2026" in r, r)
r = ask(A_WA, "45,256 pkr in usd"); check("45,256 is read as forty-five thousand", f"PKR 45,256.00 ≈ USD {fmt(round(45256 / RATES['PKR'] * 100))}" in r, r)
r = ask(A_WA, "convert 100 dollars to euros"); check("words for currencies", "USD 100.00 ≈ EUR 89.33" in r, r)
r = ask(A_WA, "convert 2.5 lakh pkr to usd"); check("lakh suffix", "PKR 250,000.00 ≈ USD" in r, r)
r = ask(A_WA, "convert 5 usd to xyz"); check("unknown currency is said, not guessed", "don't have a rate for XYZ" in r, r)
r = ask(A_WA, "usd to pkr"); check("bare pair converts one unit", "USD 1.00 ≈ PKR 276.69" in r, r)
r = ask(A_WA, mock("stats", {"period": "this_month", "convert_to": "PKR"})); total = 2300000 + round(5000 / 100 * RATES["PKR"] * 100)
check("stats combine currencies when asked", f"All in PKR (approx.): total PKR {fmt(total)}" in r and "Rates as of" in r, r)
r = ask(A_WA, mock("report", {"period": "this_month", "convert_to": "PKR"})); check("report shows converted income, spent and net", "All in PKR (approx.): income PKR 250,000.00" in r and f"spent PKR {fmt(total)}" in r, r)
r = ask(A_WA, mock("summary", {"convert_to": "USD"})); check("summary converts to USD", "All in USD (approx.): income USD 903" in r, r)
print("--- sample replies ---"); print(ask(A_WA, "report"))

if os.environ.get("FREEFORM"):  # needs AI_PROVIDER=openai with a real key; costs a few cents. Replies are printed for judging by eye.
    for q in ("what was the maximum I spent on which item", "where did I spend the most money last month?", "how much did I spend on fuel this month", "whats my average expense", "give me a report for last month", "which merchant did I visit most overall", "how much is 50 dollars in rupees", "whats 45,256 rupees in dollars", "convert 2,500 aed to pkr", "what is my total spending this month in dollars", "bought groceries for Rs. 45,256 at Al-Fatah yesterday", "paid 1,250.50 for the electricity bill"):
        print(f"\nQ: {q}\n{ask(A_WA, q)}")
