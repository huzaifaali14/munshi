"""Document OCR/analysis worker and expiry reminders, against a fake OpenAI server on :4011.
Start the API first:  AI_PROVIDER=openai OPENAI_API_KEY=test OPENAI_BASE_URL=http://localhost:4011/v1 node apps/api/dist/main.js
The worker ticks every 20s, so this takes about a minute."""
import hashlib, json, subprocess, threading, time, urllib.request, urllib.error
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer

B = "http://localhost:4000/api/v1"
seen = []
soon = (date.today() + timedelta(days=20)).isoformat()

def reply(text_part):
    name = text_part
    if "fridge" in name:
        return {"document_type": "warranty", "title": "Samsung fridge warranty", "expiry_date": soon, "expiry_confidence": 0.95, "extracted_text": "Samsung refrigerator warranty certificate valid until " + soon}
    if "blurry" in name:
        return {"document_type": "other", "title": "Blurry thing", "expiry_date": "2030-01-01", "expiry_confidence": 0.3, "extracted_text": "smudged text"}
    if "typed" in name:
        return {"document_type": "invoice", "title": "AI title", "expiry_date": None, "expiry_confidence": 0, "extracted_text": "invoice text zebrafish"}
    return {"document_type": "passport", "title": None, "expiry_date": None, "extracted_text": None}  # breaks the contract

class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        user = body["messages"][1]["content"]
        seen.append(user)
        out = reply(user[0]["text"])
        payload = json.dumps({"model": "fake", "usage": {"prompt_tokens": 10, "completion_tokens": 10}, "choices": [{"message": {"content": json.dumps(out)}}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(payload))); self.end_headers(); self.wfile.write(payload)
srv = HTTPServer(("127.0.0.1", 4011), Fake); threading.Thread(target=srv.serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def req(method, path, token, body=None, raw=None, headers=None):
    h = {"cookie": f"munshi_session={token}", "origin": "http://localhost:3000", **(headers or {})}
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    if raw is None: h["content-type"] = "application/json"
    r = urllib.request.Request(B + path, data, h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            b = resp.read(); return resp.status, (json.loads(b) if b else None)
    except urllib.error.HTTPError as e:
        return e.code, e.read()
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

psql("INSERT INTO users(google_sub,email,name) VALUES ('da-a','da-a@x.com','a') ON CONFLICT DO NOTHING")
uid = psql("SELECT id FROM users WHERE google_sub='da-a'"); tok = "da-token-a-123456"
psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day') ON CONFLICT (token_hash) DO UPDATE SET expires_at = excluded.expires_at")
psql(f"DELETE FROM extraction_runs WHERE user_id='{uid}'; DELETE FROM reminders WHERE user_id='{uid}'; DELETE FROM documents WHERE user_id='{uid}'")

def up(name, marker):
    s, d = req("POST", "/documents", tok, raw=b"%PDF-1.4\n" + marker.encode(), headers={"content-type": "application/pdf", "x-filename": name})
    assert s in (200, 201), (s, d); return d
fridge, blurry, typed, bad = up("fridge.pdf", "one"), up("blurry.pdf", "two"), up("typed.pdf", "three"), up("bad.pdf", "four")
check("uploads are queued for analysis", psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND analysis_status='pending'") == "4")
s, d = req("PATCH", f"/documents/{typed['id']}", tok, {"title": "My own title"})  # user edit before the worker runs

for _ in range(40):
    if psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND analysis_status='pending'") == "0": break
    time.sleep(3)
st = lambda i: psql(f"SELECT analysis_status FROM documents WHERE id='{i['id']}'")
check("all four processed", psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND analysis_status='pending'") == "0")
s, docs = req("GET", "/documents", tok); by = {x["id"]: x for x in docs}
f = by[fridge["id"]]
check("fridge: type, title, expiry filled", f["document_type"] == "warranty" and f["title"] == "Samsung fridge warranty" and f["expiry_date"] == soon, str(f))
check("AI-read expiry is marked as such", f["expiry_source"] == "ai" and f["analysis_status"] == "done", str(f))
s, r = req("GET", "/documents?q=refrigerator", tok); check("search finds OCR text", [x["id"] for x in r] == [fridge["id"]], str(r))
check("low-confidence expiry ignored", by[blurry["id"]]["expiry_date"] is None and st(blurry) == "done")
t = by[typed["id"]]
check("user title is not overwritten, type is filled", t["title"] == "My own title" and t["document_type"] == "invoice", str(t))
check("contract-breaking output marks failed", st(bad) == "failed" and by[bad["id"]]["document_type"] is None)
check("PDF sent as a file part", any(p["type"] == "file" for u in seen for p in u))
check("cost/runs recorded", psql(f"SELECT count(*) FROM extraction_runs WHERE user_id='{uid}' AND entity_type='document'") == "3")

s, r = req("POST", f"/documents/{bad['id']}/rescan", tok)
check("failed document can be queued again", s == 200 and r["analysis_status"] == "pending", str((s, r)))
s, r = req("POST", f"/documents/{bad['id']}/rescan", tok)
check("rescan of a pending document is refused", s == 404, str(s))

keys = lambda status: psql(f"SELECT dedupe_key FROM reminders WHERE user_id='{uid}' AND dedupe_key LIKE 'doc-expiry:{fridge['id']}:%' AND status='{status}' ORDER BY 1").splitlines()
check("one reminder planned (7 days before)", keys("active") == [f"doc-expiry:{fridge['id']}:{soon}:7"], str(keys("active")))
check("reminder fires at 09:00 user-local", psql(f"SELECT to_char(next_fire_at AT TIME ZONE (SELECT timezone FROM users WHERE id='{uid}'),'HH24:MI') FROM reminders WHERE user_id='{uid}' AND dedupe_key LIKE 'doc-expiry:{fridge['id']}:%'") == "09:00")

later = (date.today() + timedelta(days=90)).isoformat()
req("PATCH", f"/documents/{fridge['id']}", tok, {"expiry_date": later})
check("changing the date re-plans", sorted(keys("active")) == sorted([f"doc-expiry:{fridge['id']}:{later}:30", f"doc-expiry:{fridge['id']}:{later}:7"]) and keys("cancelled") == [f"doc-expiry:{fridge['id']}:{soon}:7"], f"{keys('active')} {keys('cancelled')}")
s, r = req("PATCH", f"/documents/{fridge['id']}", tok, {"expiry_date": soon})
check("a user-set date is marked as the user's", r["expiry_source"] == "user", str(r))
check("changing back re-arms the earlier reminder", f"doc-expiry:{fridge['id']}:{soon}:7" in keys("active") and len(keys("active")) == 1, str(keys("active")))
req("PATCH", f"/documents/{fridge['id']}", tok, {"expiry_date": None})
check("clearing the date cancels all", keys("active") == [])
req("PATCH", f"/documents/{fridge['id']}", tok, {"expiry_date": soon})
req("DELETE", f"/documents/{fridge['id']}", tok)
check("deleting the document cancels its reminders", keys("active") == [])
srv.shutdown()
