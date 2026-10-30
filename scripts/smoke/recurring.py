"""Recurring income/expense API and worker. Usage: recurring.py setup  (restart the API)  recurring.py verify
The worker runs on startup, so the API must be restarted between the two phases."""
import hashlib, json, subprocess, sys, urllib.request, urllib.error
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

users = {}
for n in "ab":
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('rec-{n}','rec-{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='rec-{n}'"); tok = f"rec-token-{n}-123"
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day') ON CONFLICT DO NOTHING")
    users[n] = (uid, tok)
(A_id, A), (B_id, Bt) = users["a"], users["b"]

if sys.argv[1] == "setup":
    start = (date.today() - timedelta(days=75)).isoformat()
    s, r = req("POST", "/recurring", A, {"type": "income", "label": "Salary", "amount_minor": 25000000, "currency": "PKR", "rrule": "FREQ=MONTHLY", "start_on": start})
    check("create monthly income", s in (200, 201) and r["next_run_on"] == start, str(r))
    s, r2 = req("POST", "/recurring", A, {"type": "income", "label": "X", "amount_minor": 1, "currency": "PKR", "rrule": "FREQ=MONTHLY;BYDAY=MO", "start_on": start})
    check("rejects unsupported rule", s == 400, str(s))
    s, r3 = req("POST", "/recurring", A, {"type": "expense", "label": "Gym", "amount_minor": 500000, "currency": "PKR", "rrule": "FREQ=WEEKLY", "start_on": start})
    s, _ = req("PATCH", f"/recurring/{r3['id']}", A, {"active": False}); check("pause rule", s == 200)
    s, lst = req("GET", "/recurring", Bt); check("other user sees nothing", s == 200 and lst == [], str(lst))
    s, _ = req("PATCH", f"/recurring/{r['id']}", Bt, {"active": False}); check("other user cannot pause", s == 404, str(s))
    print("now restart the API, then run verify")
else:
    s, lst = req("GET", "/recurring", A)
    sal = next(x for x in lst if x["label"] == "Salary")
    n = psql(f"SELECT count(*) FROM transactions WHERE user_id='{A_id}' AND source='recurring' AND counterparty='Salary'")
    check("caught up missed months (3 occurrences in 75 days)", n == "3", n)
    check("next run is in the future", sal["next_run_on"] > date.today().isoformat(), sal["next_run_on"])
    check("paused rule posted nothing", psql(f"SELECT count(*) FROM transactions WHERE user_id='{A_id}' AND counterparty='Gym'") == "0")
    check("no duplicate dates", psql(f"SELECT count(DISTINCT occurred_on)=count(*) FROM transactions WHERE user_id='{A_id}' AND counterparty='Salary'") == "t")
    s, _ = req("DELETE", f"/recurring/{sal['id']}", A); check("delete rule", s == 204, str(s))
    s, lst = req("GET", "/recurring", A); check("deleted rule gone", all(x["label"] != "Salary" for x in lst))
