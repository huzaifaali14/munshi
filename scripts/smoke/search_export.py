"""Cross-data search and CSV export."""
import hashlib, json, subprocess, urllib.request, urllib.error
import calendar
from datetime import date

B = "http://localhost:4000/api/v1"
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def req(method, path, token, body=None, raw=False):
    r = urllib.request.Request(B + path, json.dumps(body).encode() if body is not None else None, {"cookie": f"munshi_session={token}", "origin": "http://localhost:3000", "content-type": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            d = resp.read(); return resp.status, (d if raw else (json.loads(d) if d else None)), resp.headers
    except urllib.error.HTTPError as e:
        d = e.read()
        try: return e.code, json.loads(d), e.headers
        except Exception: return e.code, d, e.headers
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

tok = {}
for n in "ab":
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('se-{n}','se-{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='se-{n}'"); t = f"se-token-{n}-1234"; tok[n] = t
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(t.encode()).hexdigest()}',now()+interval '1 day')")
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Salary','income','system')")
A, Bt = tok["a"], tok["b"]; today = date.today().isoformat()

req("POST", "/notes", A, {"title": "Budget ideas", "content": "Review the quarterly budget with Sam"})
req("POST", "/notes", A, {"content": "Buy milk"})
req("POST", "/tasks", A, {"title": "Submit budget report", "description": "to finance"})
req("POST", "/expenses", A, {"merchant": "Carrefour", "transaction_date": today, "amount_minor": 425000, "currency": "PKR", "category": "Groceries"})
req("POST", "/expenses", A, {"merchant": "100% Organic", "transaction_date": today, "amount_minor": 1000, "currency": "PKR"})
req("POST", "/expenses", A, {"merchant": "=HYPERLINK(\"http://evil.test\",\"click\")", "transaction_date": today, "amount_minor": 500, "currency": "PKR"})
req("POST", "/expenses", A, {"merchant": "Ramen, Tokyo", "transaction_date": today, "amount_minor": 1500, "currency": "JPY"})
req("POST", "/expenses", A, {"merchant": "Old", "transaction_date": "2020-01-15", "amount_minor": 100, "currency": "PKR"})
req("POST", "/income", A, {"source": "Employer Carrefour Ltd", "received_on": today, "amount_minor": 25000000, "currency": "PKR", "category": "Salary"})
req("POST", "/notes", Bt, {"content": "Secret budget of user b"}); req("POST", "/expenses", Bt, {"merchant": "Carrefour B", "transaction_date": today, "amount_minor": 1, "currency": "PKR"})

def search(q, token=A, **kw):
    s, d, _ = req("POST", "/search", token, {"q": q, **kw}); return s, d
s, d = search("budget"); kinds = sorted((r["type"], r["title"]) for r in d["results"])
check("finds notes and tasks", s==200 and [k[0] for k in kinds]==["note","task"] or {k[0] for k in kinds}=={"note","task"}, str(kinds))
check("note matches stem words", any(r["type"]=="note" for r in search("quarterly budgets")[1]["results"]))
s, d = search("carrefour"); types = sorted(r["type"] for r in d["results"])
check("spans expenses and income", types==["expense","income"], str(types))
check("expense result shows the amount", [r["snippet"] for r in d["results"] if r["type"]=="expense"]==["PKR 4,250.00"])
s, d = search("budget", types=["notes"]); check("types filter limits sources", {r["type"] for r in d["results"]}=={"note"})
check("never returns another user's records", all("user b" not in (r["snippet"] or "") and "Carrefour B" not in r["title"] for r in search("budget")[1]["results"] + search("carrefour")[1]["results"]))
check("other user sees only their own", [r["title"] for r in search("carrefour", Bt)[1]["results"]]==["Carrefour B"])
check("a % in the query is literal, not a wildcard", [r["title"] for r in search("100%")[1]["results"]]==["100% Organic"], str(search("100%")[1]))
check("an underscore is literal too", search("c_rrefour")[1]["results"]==[])
check("SQL-ish input is just text", search("'; DROP TABLE notes; --")[0]==200 and psql("SELECT count(*) FROM notes")!="0")
check("one-character query -> 400", req("POST", "/search", A, {"q": "a"})[0]==400)
check("unknown source type -> 400", req("POST", "/search", A, {"q": "budget", "types": ["users"]})[0]==400)
check("unauthenticated -> 401", req("POST", "/search", "bogus", {"q": "budget"})[0]==401)

# ---------- CSV ----------
s, raw, h = req("GET", f"/reports/export.csv?from={today[:8]}01&to={today[:8]}{calendar.monthrange(date.today().year, date.today().month)[1]}", A, raw=True); csv = raw.decode(); lines = csv.strip().split("\r\n")
check("CSV headers and download disposition", s==200 and h["content-type"].startswith("text/csv") and "attachment" in h["content-disposition"] and lines[0]=="date,type,merchant_or_source,category,amount,currency,status,payment_method,source", lines[0])
check("amounts are exact decimals in the currency's precision", f"{today},expense,Carrefour,Groceries,4250.00,PKR,posted,,manual" in lines)
check("zero-decimal currency has no fraction; commas are quoted", f'{today},expense,"Ramen, Tokyo",,1500,JPY,posted,,manual' in lines, str([l for l in lines if "Ramen" in l]))
check("formula-looking merchants are neutralised", any("'=HYPERLINK" in l for l in lines) and not any(l.split(",")[2].startswith("=") for l in lines if l.count(",")>=8), str([l for l in lines if "HYPERLINK" in l]))
check("range filter excludes older records", "Old" not in csv)
check("other user's rows are never exported", "Carrefour B" not in csv)
s, raw, _ = req("GET", f"/reports/export.csv?from=2020-01-01&to=2020-12-31&type=expense", A, raw=True); check("type + range filters", s==200 and "Old" in raw.decode() and "Carrefour" not in raw.decode())
s, raw, _ = req("GET", f"/reports/export.csv?from=2020-01-01&to=2020-12-31&type=income", A, raw=True); check("income-only export of an empty range is header-only", raw.decode().strip()=="date,type,merchant_or_source,category,amount,currency,status,payment_method,source")
check("inverted range -> 400", req("GET", "/reports/export.csv?from=2026-02-01&to=2026-01-01", A, raw=True)[0]==400)
check("CSV requires a session", req("GET", "/reports/export.csv", "bogus", raw=True)[0]==401)
