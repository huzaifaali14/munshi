import base64, hashlib, json, struct, subprocess, time, urllib.request, urllib.error, zlib

B = "http://localhost:4000/api/v1"
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def req(method, path, token, body=None, headers=None):
    h = {"cookie": f"munshi_session={token}", "origin": "http://localhost:3000", "content-type": "application/json", **(headers or {})}
    r = urllib.request.Request(B + path, json.dumps(body).encode() if body is not None else None, h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read(); return resp.status, (json.loads(raw) if raw and resp.headers.get_content_type()=="application/json" else raw)
    except urllib.error.HTTPError as e:
        raw = e.read(); 
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw
def png(rgb):
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB",1,1,8,2,0,0,0)) + chunk(b"IDAT", zlib.compress(b"\x00"+bytes(rgb))) + chunk(b"IEND", b"")
def sim(mid, caption, img):
    r = urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps({"from":"923001112233","id":mid,"text":caption,"image_base64":base64.b64encode(img).decode()}).encode(), {"content-type":"application/json"})
    urllib.request.urlopen(r)
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)
def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

tokens = {}
for n in ("a","b"):
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('api-{n}','{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='api-{n}'")
    tok = f"tok-{n}-12345"; tokens[n] = (uid, tok)
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day')")
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Fuel','expense','system'),('{uid}','Other','expense','system'),('{uid}','Salary','income','system')")
uidA, A = tokens["a"]; uidB, Bt = tokens["b"]
link_wa(uidA, '923001112233')

today = time.strftime("%Y-%m-%d")
good = {"merchant":"Carrefour","transaction_date":today,"currency":"PKR","subtotal_minor":420000,"tax_minor":5000,"discount_minor":0,"total_minor":425000,"payment_method":None,"category":"Groceries",
        "items":[{"name":"Rice","quantity":1,"unit_price_minor":420000,"total_minor":420000}],"confidence":{"merchant":0.98,"transaction_date":0.96,"currency":0.99,"total":0.99},"warnings":[]}
sim("api.1", "mock:"+json.dumps(good), png((255,0,0)))
sim("api.2", "mock:"+json.dumps({**good,"merchant":"Shell","category":"Fuel","total_minor":320000,"subtotal_minor":None,"tax_minor":None,"items":[],"confidence":{**good["confidence"],"total":0.5}}), png((0,255,0)))
time.sleep(5)

s, page = req("GET", "/expenses", A); items = page["items"]
check("list returns both expenses", s==200 and len(items)==2, str(page))
auto = next(i for i in items if i["merchant"]=="Carrefour"); pend = next(i for i in items if i["merchant"]=="Shell")
check("auto expense posted w/ category+receipt", auto["status"]=="posted" and auto["category"]["name"]=="Groceries" and auto["receipt_id"])
check("uncertain expense pending_review w/ reasons", pend["status"]=="pending_review" and "total_low_confidence" in pend["review_reasons"], str(pend))

s, d = req("GET", f"/expenses/{auto['id']}", A); check("detail includes items", s==200 and len(d["items"])==1 and d["items"][0]["total_minor"]==420000)
s, f = req("GET", f"/receipts/{auto['receipt_id']}/file", A); check("owner downloads own receipt (png)", s==200 and f[:4]==b"\x89PNG")
s, _ = req("GET", f"/receipts/{auto['receipt_id']}/file", Bt); check("other user cannot read receipt file", s==404, str(s))
s, _ = req("GET", f"/expenses/{auto['id']}", Bt); check("other user cannot read expense", s==404, str(s))
s, _ = req("PATCH", f"/expenses/{auto['id']}", Bt, {"version":1,"amount_minor":1}); check("other user cannot edit expense", s==404, str(s))
s, _ = req("DELETE", f"/expenses/{auto['id']}", Bt); check("other user cannot delete expense", s==404, str(s))
s, bl = req("GET", "/expenses", Bt); check("other user's list is empty", s==200 and bl["items"]==[])
s, _ = req("GET", "/expenses", "bogus"); check("invalid session rejected", s==401)

s, p1 = req("PATCH", f"/expenses/{pend['id']}", A, {"version":pend["version"],"amount_minor":330000,"category":"Fuel"})
check("edit amount bumps version", s==200 and p1["amount_minor"]==330000 and p1["version"]==pend["version"]+1, str(p1))
s, p2 = req("PATCH", f"/expenses/{pend['id']}", A, {"version":pend["version"],"amount_minor":1})
check("stale version -> 409", s==409, str(p2))
s, _ = req("PATCH", f"/expenses/{pend['id']}", A, {"version":p1["version"],"amount_minor":-5}); check("negative amount -> 400", s==400)
s, _ = req("PATCH", f"/expenses/{pend['id']}", A, {"version":p1["version"],"category":"NoSuch"}); check("unknown category -> 422", s==422)
s, _ = req("PATCH", f"/expenses/{pend['id']}", A, {"version":p1["version"],"user_id":uidB}); check("body user_id ignored (no 500)", s in (200,400))
s, c1 = req("POST", f"/expenses/{pend['id']}/confirm", A); check("confirm -> posted", s==200 and c1["status"]=="posted", str(c1))
s, _ = req("POST", f"/expenses/{pend['id']}/confirm", A); check("confirm again -> 409", s==409)
check("receipt marked confirmed", psql(f"SELECT review_status FROM receipts WHERE transaction_id='{pend['id']}'")=="confirmed")

body = {"merchant":"Fuel station","transaction_date":today,"amount_minor":320000,"currency":"PKR","category":"fuel","source":"manual"}
s, m1 = req("POST", "/expenses", A, body, {"idempotency-key":"key-12345678"})
s2, m2 = req("POST", "/expenses", A, body, {"idempotency-key":"key-12345678"})
check("manual create (case-insensitive category)", s==200 or s==201, str(m1))
check("same idempotency key -> same record", m1["id"]==m2["id"] and psql("SELECT count(*) FROM transactions WHERE dedupe_key='idem:key-12345678'")=="1")
s, _ = req("POST", "/expenses", A, {**body,"amount_minor":1}, {"idempotency-key":"key-12345678"}); check("key reuse w/ different body -> 422", s==422)
s, _ = req("POST", "/expenses", A, {**body,"currency":"XYZ"}); check("unsupported currency -> 422", s==422)
s, _ = req("POST", "/expenses", A, {**body,"transaction_date":"2026-02-31x"}); check("bad date -> 400", s==400)
s, _ = req("POST", "/expenses", A, body, {"origin":"http://evil.test"}) ; check("POST with foreign origin -> 403 or ok-with-guard", s in (403,))

s, pg1 = req("GET", "/expenses?limit=2", A); s, pg2 = req("GET", f"/expenses?limit=2&cursor={pg1['next_cursor']}", A)
ids = [i["id"] for i in pg1["items"]+pg2["items"]]
check("pagination: 3 distinct expenses over 2 pages", len(ids)==3==len(set(ids)) and pg2["next_cursor"] is None, str((len(pg1["items"]),len(pg2["items"]))))
s, q = req("GET", "/expenses?q=shell", A); check("search by merchant", len(q["items"])==1)
s, q = req("GET", "/expenses?status=pending_review", A); check("filter by status", q["items"]==[])
s, _ = req("GET", "/expenses?limit=1000", A); check("limit>100 -> 400", s==400)
s, _ = req("GET", "/expenses/not-a-uuid", A); check("bad uuid -> 400", s==400)

s, inc = req("POST", "/income", A, {"source":"Employer","received_on":today,"amount_minor":25000000,"currency":"PKR","category":"Salary"})
check("income create", s in (200,201) and inc["source"]=="Employer" and inc["category"]["name"]=="Salary", str(inc))
s, il = req("GET", "/income", A); check("income list isolated from expenses", len(il["items"])==1)
s, ex = req("GET", "/expenses", A); check("expenses list excludes income", all(i["merchant"]!="Employer" for i in ex["items"]))
s, cats = req("GET", "/categories?kind=income", A); check("categories filter", [c["name"] for c in cats]==["Salary"], str(cats))

s, _ = req("DELETE", f"/expenses/{auto['id']}", A); check("delete -> 204", s==204)
s, _ = req("GET", f"/expenses/{auto['id']}", A); check("deleted expense -> 404", s==404)
print("audit actions:", psql("SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM audit_logs WHERE entity_type='transaction'"))
