"""Document vault: upload validation, dedupe, search, update, download headers, isolation, delete."""
import hashlib, json, subprocess, urllib.request, urllib.error

B = "http://localhost:4000/api/v1"
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def req(method, path, token, body=None, headers=None, raw=None):
    h = {"cookie": f"munshi_session={token}", "origin": "http://localhost:3000", **(headers or {})}
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    if raw is None: h["content-type"] = "application/json"
    r = urllib.request.Request(B + path, data, h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            b = resp.read(); return resp.status, b, {k.lower(): v for k, v in resp.headers.items()}
    except urllib.error.HTTPError as e:
        return e.code, e.read(), {k.lower(): v for k, v in e.headers.items()}
def j(b):
    try: return json.loads(b)
    except Exception: return b
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

users = {}
for n in "ab":
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('doc-{n}','doc-{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='doc-{n}'"); tok = f"doc-token-{n}-123"
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day') ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at")
    users[n] = (uid, tok)
A, Bt = users["a"][1], users["b"][1]
psql(f"DELETE FROM documents WHERE user_id IN ('{users['a'][0]}','{users['b'][0]}')")  # idempotent reruns
pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF passport renewal"

s, b, _ = req("POST", "/documents", A, raw=pdf, headers={"content-type": "application/pdf", "x-filename": "Passport%20scan.pdf"})
d = j(b); check("upload pdf", s in (200, 201) and d["mime_type"] == "application/pdf" and d["title"] == "Passport scan.pdf", str(d))
s, b, _ = req("POST", "/documents", A, raw=pdf, headers={"content-type": "application/pdf", "x-filename": "again.pdf"})
check("identical upload returns the same record", j(b)["id"] == d["id"])
check("only one row stored", psql(f"SELECT count(*) FROM documents WHERE user_id='{users['a'][0]}'") == "1")
s, b, _ = req("POST", "/documents", A, raw=b"<html><script>alert(1)</script></html>", headers={"content-type": "application/pdf", "x-filename": "x.pdf"})
check("rejects HTML disguised as PDF", s == 415, str(s))
s, b, _ = req("POST", "/documents", A, raw=b"", headers={"content-type": "application/pdf"})
check("rejects empty upload", s == 400, str(s))
s, b, _ = req("POST", "/documents", A, raw=b"%PDF-" + b"0" * (11 * 1024 * 1024), headers={"content-type": "application/pdf"})
check("rejects oversize upload", s == 413, str(s))
s, b, _ = req("POST", "/documents", None or "", raw=pdf, headers={"content-type": "application/pdf"})
check("requires a session", s == 401, str(s))

s, b, _ = req("PATCH", f"/documents/{d['id']}", A, {"title": "Passport", "document_type": "id", "expiry_date": "2031-05-01"})
u = j(b); check("update metadata", s == 200 and u["title"] == "Passport" and u["expiry_date"] == "2031-05-01" and u["document_type"] == "id", str(u))
s, b, _ = req("PATCH", f"/documents/{d['id']}", A, {})
check("empty update rejected", s == 400, str(s))
s, b, _ = req("GET", "/documents?q=passport", A); check("search by title", len(j(b)) == 1)
s, b, _ = req("GET", "/documents?q=nothingmatches", A); check("search no match", j(b) == [])
s, b, _ = req("POST", "/search", A, {"q": "passport", "types": ["documents"]}); check("cross-data search finds the document", s == 200 and [r["type"] for r in j(b)["results"]] == ["document"], str(j(b)))
s, b, _ = req("POST", "/search", Bt, {"q": "passport", "types": ["documents"]}); check("search does not leak to other users", j(b)["results"] == [], str(j(b)))
s, b, _ = req("POST", "/documents", A, raw=b"%PDF-1.4 fridge", headers={"content-type": "application/pdf", "x-filename": "Fridge_warranty-2026.pdf"})
s, b, _ = req("GET", "/documents?q=warranty", A); check("filename with extension and separators is searchable", len(j(b)) == 1, str(j(b)))
s, b, _ = req("GET", "/documents?type=warranty", A); check("filter by type", j(b) == [])

s, b, h = req("GET", f"/documents/{d['id']}/file", A)
check("download returns the bytes", s == 200 and b == pdf)
check("download is an attachment with nosniff", "attachment" in h.get("content-disposition", "") and h.get("x-content-type-options") == "nosniff", str(h))

s, b, _ = req("GET", "/documents", Bt); check("other user lists nothing", j(b) == [])
s, b, _ = req("GET", f"/documents/{d['id']}/file", Bt); check("other user cannot download", s == 404, str(s))
s, b, _ = req("PATCH", f"/documents/{d['id']}", Bt, {"title": "hijack"}); check("other user cannot edit", s == 404, str(s))
s, b, _ = req("DELETE", f"/documents/{d['id']}", Bt); check("other user cannot delete", s == 404, str(s))

s, b, _ = req("DELETE", f"/documents/{d['id']}", A); check("delete", s == 204, str(s))
s, b, _ = req("GET", "/documents", A); check("deleted not listed", all(x["id"] != d["id"] for x in j(b)))
s, b, _ = req("GET", f"/documents/{d['id']}/file", A); check("deleted not downloadable", s == 404, str(s))
s, b, _ = req("POST", "/documents", A, raw=pdf, headers={"content-type": "application/pdf"}); check("re-upload after delete works", s in (200, 201), str(s))
