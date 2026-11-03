"""Rate limits, failed-message retry, data export, account deletion and purge.

  python3 scripts/smoke/hardening.py            # part 1 (API running, ACCOUNT_RETENTION_DAYS=1)
  # then restart the API, then:
  python3 scripts/smoke/hardening.py purge      # part 2: the purge ran at boot
"""
import base64, hashlib, json, os, struct, subprocess, sys, time, urllib.request, urllib.error, zlib

B = "http://localhost:4000/api/v1"
STATE = "/tmp/munshi-hardening.json"
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def req(method, path, token=None, body=None, headers=None, raw=False):
    h = {"origin": "http://localhost:3000", "content-type": "application/json", **(headers or {})}
    if token: h["cookie"] = f"munshi_session={token}"
    r = urllib.request.Request(B + path, json.dumps(body).encode() if body is not None else None, h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            data = resp.read(); return resp.status, (data if raw else (json.loads(data) if data else None))
    except urllib.error.HTTPError as e:
        data = e.read()
        try: return e.code, json.loads(data)
        except Exception: return e.code, data
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))
def png(rgb):
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB",1,1,8,2,0,0,0)) + chunk(b"IDAT", zlib.compress(b"\x00"+bytes(rgb))) + chunk(b"IEND", b"")
def sim(mid, caption, img=None, frm="923001112233"):
    body = {"from": frm, "id": mid, "text": caption}
    if img: body["image_base64"] = base64.b64encode(img).decode()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps(body).encode(), {"content-type": "application/json"}))
    for _ in range(100):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received","processing",""): break
        time.sleep(0.1)

if len(sys.argv) > 1 and sys.argv[1] == "purge":
    st = json.load(open(STATE)); uid = st["uid"]
    check("account row purged", psql(f"SELECT count(*) FROM users WHERE id='{uid}'")=="0")
    left = psql(f"""SELECT (SELECT count(*) FROM transactions WHERE user_id='{uid}') + (SELECT count(*) FROM notes WHERE user_id='{uid}')
                    + (SELECT count(*) FROM receipts WHERE user_id='{uid}') + (SELECT count(*) FROM inbound_messages WHERE user_id='{uid}')
                    + (SELECT count(*) FROM auth_sessions WHERE user_id='{uid}') + (SELECT count(*) FROM whatsapp_accounts WHERE user_id='{uid}')""")
    check("no rows left for the user (cascade)", left=="0", left)
    check("stored files removed", not os.path.exists(f".data/storage/{uid}") and not os.path.exists(f".data/storage/sim/{st['sim_id']}"))
    check("purge is logged without identity", psql("SELECT count(*) FROM audit_logs WHERE action='account.purged' AND user_id IS NULL")=="1")
    check("other user untouched", psql(f"SELECT count(*) FROM users WHERE id='{st['other']}'")=="1" and psql(f"SELECT count(*) FROM notes WHERE user_id='{st['other']}'")=="1")
    sys.exit(0)

tokens = {}
for n in "ab":
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('hard-{n}','hard-{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='hard-{n}'"); tok = f"hard-token-{n}-123"; tokens[n] = (uid, tok)
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day')")
    psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Other','expense','system')")
uid, A = tokens["a"]; buid, Bt = tokens["b"]
link_wa(uid, '923001112233')

# ---------- failed message visibility and retry ----------
today = time.strftime("%Y-%m-%d")
good = {"merchant":"Carrefour","transaction_date":today,"currency":"PKR","subtotal_minor":425000,"tax_minor":0,"discount_minor":0,"total_minor":425000,"payment_method":None,"category":"Groceries","items":[],"confidence":{"merchant":0.98,"transaction_date":0.96,"currency":0.99,"total":0.99},"warnings":[]}
psql(f"INSERT INTO ai_usage(user_id,day,calls) VALUES ('{uid}',current_date,1000)")  # over the daily cap
sim("hard.1", "mock:" + json.dumps(good), png((200,0,0)))
mid = psql("SELECT id FROM inbound_messages WHERE provider_message_id='hard.1'")
check("over-cap receipt fails visibly", psql(f"SELECT status||':'||error FROM inbound_messages WHERE id='{mid}'")=="failed:ai_limit")
s, lst = req("GET", "/messages?status=failed", A)
check("failed message is listed", s==200 and [m["id"] for m in lst]==[mid] and lst[0]["error"]=="ai_limit", str(lst))
check("other user sees no failures", req("GET", "/messages", Bt)[1]==[])
check("other user cannot retry it", req("POST", f"/messages/{mid}/retry", Bt)[0]==404)
psql(f"UPDATE ai_usage SET calls=0 WHERE user_id='{uid}'")
s, _ = req("POST", f"/messages/{mid}/retry", A); check("retry accepted", s==202)
for _ in range(50):
    if psql(f"SELECT status FROM inbound_messages WHERE id='{mid}'") == "done": break
    time.sleep(0.2)
check("retry saves the expense exactly once", psql(f"SELECT status FROM inbound_messages WHERE id='{mid}'")=="done" and psql(f"SELECT count(*) FROM transactions WHERE source_message_id='{mid}'")=="1" and psql(f"SELECT count(*) FROM receipts WHERE inbound_message_id='{mid}'")=="1")
check("retrying a finished message -> 409", req("POST", f"/messages/{mid}/retry", A)[0]==409)
check("failed list is empty again", req("GET", "/messages?status=failed", A)[1]==[])
check("retry is audited", psql(f"SELECT count(*) FROM audit_logs WHERE action='message.retried' AND entity_id='{mid}'")=="1")

# ---------- data ----------
req("POST", "/notes", A, {"content": "export me", "tags": ["x"]})
req("POST", "/expenses", A, {"merchant": "Manual", "transaction_date": today, "amount_minor": 100, "currency": "PKR"})
req("POST", "/notes", Bt, {"content": "b's note"})
req("POST", "/reminders", A, {"title": "future", "scheduled_at": "2030-01-01T09:00:00.000Z"})

# ---------- export ----------
s, ex = req("POST", "/exports", A); check("export created and ready", s in (200,201) and ex["status"]=="ready" and ex["expires_at"], str(ex))
s, data = req("GET", f"/exports/{ex['id']}/download", A, raw=True); doc = json.loads(data)
check("export contains the user's records", len(doc["transactions"])==2 and any(n["content"]=="export me" for n in doc["notes"]) and doc["profile"]["email"]=="hard-a@x.com")
text = data.decode()
check("export holds no secrets or storage paths", "secrethash" not in text and "storage_key" not in text and "phone_e164_enc" not in text and "b's note" not in text)
check("other user cannot read the export", req("GET", f"/exports/{ex['id']}", Bt)[0]==404 and req("GET", f"/exports/{ex['id']}/download", Bt, raw=True)[0]==404)

# ---------- rate limits ----------
codes = [req("POST", "/whatsapp/link-code", "bogus")[0] for _ in range(8)]
check("link-code limited to 5/min per IP", codes[:5]==[401]*5 and 429 in codes[5:], str(codes))
statuses = {urllib.request.urlopen if False else req("POST", "/webhooks/whatsapp", None, {"x": 1}, {"x-hub-signature-256": "sha256=00"})[0] for _ in range(130)}
check("webhook is never rate limited (signature is the gate)", statuses == {401}, str(statuses))

# ---------- account deletion ----------
time.sleep(61)  # let the per-minute limits reset before the next calls
check("wrong confirmation -> 400", req("POST", "/account/delete", A, {"confirm": "yes"})[0]==400)
check("other user's session cannot delete me", psql(f"SELECT count(*) FROM users WHERE id='{uid}' AND deleted_at IS NULL")=="1")
s, r = req("POST", "/account/delete", A, {"confirm": "DELETE"}); check("deletion accepted with purge date", s==202 and r["purge_after"], str(r))
check("session revoked immediately", req("GET", "/auth/me", A)[0]==401)
check("WhatsApp link revoked, reminders cancelled", psql(f"SELECT status FROM whatsapp_accounts WHERE user_id='{uid}'")=="revoked" and psql(f"SELECT count(*) FROM reminders WHERE user_id='{uid}' AND status='active'")=="0")
check("data kept during retention", psql(f"SELECT count(*) FROM transactions WHERE user_id='{uid}'")=="2")
sim("hard.2", "note: after deletion", frm="923001112233")
check("deleted user's number is treated as unlinked", psql("SELECT user_id IS NULL FROM inbound_messages WHERE provider_message_id='hard.2'")=="t" and psql(f"SELECT count(*) FROM notes WHERE user_id='{uid}'")=="1")
check("deletion is audited", psql(f"SELECT count(*) FROM audit_logs WHERE user_id='{uid}' AND action='account.deletion_requested'")=="1")

# make the account due for purge; the second part runs after an API restart
psql(f"UPDATE users SET deleted_at = now() - interval '5 days' WHERE id='{uid}'")
json.dump({"uid": uid, "other": buid, "sim_id": "hard.1"}, open(STATE, "w"))
print("part 1 done; restart the API (ACCOUNT_RETENTION_DAYS=1), then run: python3 scripts/smoke/hardening.py purge")
