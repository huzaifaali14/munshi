"""Reports reconcile with the underlying transactions; budgets and savings goals."""
import hashlib, json, subprocess, urllib.request, urllib.error
from datetime import date, timedelta

B = "http://localhost:4000/api/v1"
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def req(method, path, token, body=None):
    h = {"cookie": f"munshi_session={token}", "origin": "http://localhost:3000", "content-type": "application/json"}
    r = urllib.request.Request(B + path, json.dumps(body).encode() if body is not None else None, h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read(); return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

tokens = {}
for n in "ab":
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('rep-{n}','rep-{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='rep-{n}'"); tok = f"rep-token-{n}-123"; tokens[n] = (uid, tok)
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day')")
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Fuel','expense','system'),('{uid}','Other','expense','system'),('{uid}','Salary','income','system')")
uid, A = tokens["a"]; _, Bt = tokens["b"]
today = date.today(); first_of_month = today.replace(day=1)
last_month = (first_of_month - timedelta(days=1)).replace(day=10)
d = today.isoformat()
def exp(merchant, amt, cat, cur="PKR", when=d): return req("POST", "/expenses", A, {"merchant": merchant, "transaction_date": when, "amount_minor": amt, "currency": cur, "category": cat})[1]

g1 = exp("Carrefour", 425000, "Groceries"); g2 = exp("Imtiaz", 100000, "Groceries"); exp("Shell", 320000, "Fuel")
exp("Cafe", 2500, "Other", "USD"); exp("Last month", 10000, "Other", when=last_month.isoformat())
req("POST", "/income", A, {"source": "Employer", "received_on": d, "amount_minor": 25000000, "currency": "PKR", "category": "Salary"})
cat = {c["name"]: c["id"] for c in req("GET", "/categories", A)[1]}
# refund linked to the first grocery expense, a pending record and a deleted record (all via SQL: no API for these)
psql(f"INSERT INTO transactions(user_id,type,status,amount_minor,currency,occurred_on,counterparty,category_id,refund_of_id,source) VALUES ('{uid}','refund','posted',50000,'PKR','{d}','Carrefour','{cat['Groceries']}','{g1['id']}','manual')")
psql(f"INSERT INTO transactions(user_id,type,status,amount_minor,currency,occurred_on,counterparty,category_id,source) VALUES ('{uid}','expense','pending_review',99999,'PKR','{d}','Unsure','{cat['Other']}','whatsapp')")
junk = exp("Deleted", 777, "Other"); req("DELETE", f"/expenses/{junk['id']}", A)

s, r = req("GET", "/reports/summary", A)
pkr = next(c for c in r["currencies"] if c["currency"]=="PKR"); usd = next(c for c in r["currencies"] if c["currency"]=="USD")
check("PKR income", pkr["income_minor"]==25000000, str(pkr))
check("PKR gross expenses exclude pending and deleted", pkr["expense_minor"]==845000, str(pkr))
check("PKR refunds", pkr["refund_minor"]==50000)
check("PKR net expense = expenses - refunds", pkr["net_expense_minor"]==795000)
check("PKR net flow", pkr["net_flow_minor"]==25000000-795000)
check("PKR counts posted records only", pkr["transaction_count"]==5, str(pkr["transaction_count"]))
check("currencies are never mixed", usd["expense_minor"]==2500 and usd["income_minor"]==0 and len(r["currencies"])==2, str(r["currencies"]))
check("pending reported separately", r["pending_review_count"]==1)
check("default range = current month", r["from"]==first_of_month.isoformat() and r["to"][:7]==d[:7])

# independent reconciliation straight from the database
db = psql(f"""SELECT sum(CASE type WHEN 'income' THEN amount_minor WHEN 'expense' THEN -amount_minor WHEN 'refund' THEN amount_minor END)
              FROM transactions WHERE user_id='{uid}' AND currency='PKR' AND status='posted' AND deleted_at IS NULL AND occurred_on >= '{first_of_month}'""")
check("net flow reconciles with raw rows", int(db)==pkr["net_flow_minor"], db)

s, cats = req("GET", "/reports/categories", A); items = {(i["category"]["name"] if i["category"] else None, i["currency"]): i for i in cats["items"]}
check("Groceries net of refund", items[("Groceries","PKR")]["total_minor"]==475000 and items[("Groceries","PKR")]["transaction_count"]==3, str(items))
check("Fuel total", items[("Fuel","PKR")]["total_minor"]==320000)
check("USD kept separate", items[("Other","USD")]["total_minor"]==2500)
check("sorted largest first", [i["total_minor"] for i in cats["items"] if i["currency"]=="PKR"]==[475000, 320000])

s, tr = req("GET", "/reports/trends?months=3", A); months = {(i["month"], i["currency"]): i for i in tr["items"]}
check("trends include previous month", (last_month.isoformat()[:7], "PKR") in months and months[(last_month.isoformat()[:7],"PKR")]["net_expense_minor"]==10000, str(tr))
check("trends current month net expense", months[(d[:7],"PKR")]["net_expense_minor"]==795000)
s, e = req("GET", "/reports/summary?from=2000-01-01&to=2000-01-31", A); check("empty range -> no rows", e["currencies"]==[] and e["pending_review_count"]==0)
s, _ = req("GET", "/reports/summary?from=2026-02-01&to=2026-01-01", A); check("inverted range -> 400", s==400)
s, o = req("GET", "/reports/summary", Bt); check("other user's report is empty", o["currencies"]==[])

# AC-10: correct an amount and the report follows
req("PATCH", f"/expenses/{g2['id']}", A, {"version": g2["version"], "amount_minor": 200000})
s, cats = req("GET", "/reports/categories", A); items = {(i["category"]["name"] if i["category"] else None, i["currency"]): i for i in cats["items"]}
check("edited amount flows into reports", items[("Groceries","PKR")]["total_minor"]==575000, str(items[("Groceries","PKR")]))

# ---------- budgets ----------
start = first_of_month.isoformat(); end = (first_of_month.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
s, b = req("POST", "/budgets", A, {"category_id": cat["Groceries"], "period_start": start, "period_end": end.isoformat(), "limit_minor": 600000, "currency": "PKR"})
check("budget create with usage", s in (200,201) and b["spent_minor"]==575000 and b["remaining_minor"]==25000 and abs(b["utilization"]-0.9583)<0.001, str(b))
check("budget period round-trips", b["period_start"]==start and b["period_end"]==end.isoformat())
s, _ = req("POST", "/budgets", A, {"category_id": cat["Groceries"], "period_start": end.isoformat(), "period_end": (end+timedelta(days=5)).isoformat(), "limit_minor": 1000, "currency": "PKR"}); check("overlapping budget -> 409", s==409)
s, f = req("POST", "/budgets", A, {"category_id": cat["Fuel"], "period_start": start, "period_end": end.isoformat(), "limit_minor": 300000, "currency": "PKR"}); check("other category may share the period", s in (200,201) and f["utilization"]>1, str(f))
s, _ = req("POST", "/budgets", A, {"category_id": cat["Salary"], "period_start": start, "period_end": end.isoformat(), "limit_minor": 1000, "currency": "PKR"}); check("income category cannot be budgeted -> 422", s==422)
s, _ = req("POST", "/budgets", A, {"category_id": cat["Other"], "period_start": end.isoformat(), "period_end": start, "limit_minor": 1000, "currency": "PKR"}); check("reversed period -> 400", s==400)
s, u = req("PATCH", f"/budgets/{b['id']}", A, {"version": b["version"], "limit_minor": 500000}); check("update limit", s==200 and u["remaining_minor"]==-75000 and u["version"]==b["version"]+1, str(u))
s, _ = req("PATCH", f"/budgets/{b['id']}", A, {"version": b["version"], "limit_minor": 1}); check("stale budget version -> 409", s==409)
check("other user cannot see budgets", req("GET", "/budgets", Bt)[1]==[])
s, _ = req("PATCH", f"/budgets/{b['id']}", Bt, {"version": 1, "limit_minor": 1}); check("other user cannot edit budget -> 404", s==404)
s, _ = req("DELETE", f"/budgets/{f['id']}", A); check("delete budget", s==204)
s, again = req("POST", "/budgets", A, {"category_id": cat["Fuel"], "period_start": start, "period_end": end.isoformat(), "limit_minor": 400000, "currency": "PKR"}); check("deleted budget frees the period", s in (200,201))

# ---------- savings goals ----------
s, g = req("POST", "/savings-goals", A, {"name": "Emergency fund", "target_minor": 1000000, "currency": "PKR", "target_date": "2027-06-30"})
check("goal create", s in (200,201) and g["saved_minor"]==0 and g["progress"]==0, str(g))
s, g = req("POST", f"/savings-goals/{g['id']}/contributions", A, {"amount_minor": 250000, "contributed_on": d}); check("contribution -> progress 25%", g["saved_minor"]==250000 and g["progress"]==0.25, str(g))
s, _ = req("POST", f"/savings-goals/{g['id']}/contributions", A, {"amount_minor": -300000, "contributed_on": d}); check("over-withdrawal -> 422", s==422)
s, g = req("POST", f"/savings-goals/{g['id']}/contributions", A, {"amount_minor": -50000, "contributed_on": d}); check("withdrawal reduces saved", g["saved_minor"]==200000)
s, _ = req("POST", f"/savings-goals/{g['id']}/contributions", A, {"amount_minor": 0, "contributed_on": d}); check("zero contribution -> 400", s==400)
s, _ = req("POST", f"/savings-goals/{g['id']}/contributions", Bt, {"amount_minor": 5, "contributed_on": d}); check("other user cannot contribute -> 404", s==404)
s, c = req("PATCH", f"/savings-goals/{g['id']}", A, {"version": g["version"], "status": "cancelled"}); check("cancel goal", s==200 and c["status"]=="cancelled")
s, _ = req("POST", f"/savings-goals/{g['id']}/contributions", A, {"amount_minor": 5, "contributed_on": d}); check("inactive goal rejects contributions -> 409", s==409)
check("goals isolated per user", req("GET", "/savings-goals", Bt)[1]==[])
