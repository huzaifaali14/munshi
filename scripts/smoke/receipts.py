import base64, json, struct, subprocess, time, urllib.request, zlib
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)

B = "http://localhost:4000/api/v1"
FROM = "923001112233"

def png(rgb):
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    raw = b"\x00" + bytes(rgb)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))

def sim(mid, caption=None, img=None, text=None):
    body = {"from": FROM, "id": mid}
    if img is not None: body["image_base64"] = base64.b64encode(img).decode()
    if caption is not None: body["text"] = caption
    if text is not None: body["text"] = text
    req = urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps(body).encode(), {"content-type": "application/json"})
    return urllib.request.urlopen(req).status

def psql(q):
    return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()

good = {"merchant":"Carrefour","transaction_date":time.strftime("%Y-%m-%d"),"currency":"PKR","subtotal_minor":420000,"tax_minor":5000,"discount_minor":0,"total_minor":425000,"payment_method":None,"category":"Groceries",
        "items":[{"name":"Rice","quantity":1,"unit_price_minor":420000,"total_minor":420000}],
        "confidence":{"merchant":0.98,"transaction_date":0.96,"currency":0.99,"total":0.99},"warnings":[]}
mock = lambda d: "mock:" + json.dumps(d)

# user, categories, verified whatsapp account
psql("INSERT INTO users(google_sub,email,name) VALUES ('rc-smoke','rc@x.com','RC') ON CONFLICT DO NOTHING")
uid = psql("SELECT id FROM users WHERE google_sub='rc-smoke'")
psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Other','expense','system') ON CONFLICT DO NOTHING")
link_wa(uid, FROM)

img1 = png((255,0,0)); img2 = png((0,255,0)); img3 = png((0,0,255)); img4 = png((9,9,9)); img5 = png((1,2,3))
sim("rc.1", mock(good), img1)
sim("rc.1", mock(good), img1)                                   # replay: same provider id
sim("rc.2", mock({**good, "confidence": {**good["confidence"], "total": 0.6}}), img2)
sim("rc.3", mock({**good, "total_minor": 999999}), img3)       # total does not reconcile
sim("rc.4", mock({**good, "total_minor": None}), img4)          # missing total
sim("rc.5", mock(good), img1)                                    # same image, new message
sim("rc.6", mock(good), b"<html>not an image</html>")           # not an image
sim("rc.7", None, img5)                                          # no caption: asked what it is, nothing read
sim("rc.8", None, None, text="spent 500 on lunch")               # text: placeholder
time.sleep(6)

print("inbound:");   print(psql("SELECT provider_message_id||' '||message_type||' '||status||' '||coalesce(error,'-') FROM inbound_messages ORDER BY provider_message_id"))
print("expenses:");  print(psql("SELECT status||' '||amount_minor||' '||currency||' '||counterparty||' '||occurred_on||' '||metadata->>'review_reasons' FROM transactions ORDER BY created_at"))
print("receipts:");  print(psql("SELECT review_status||' '||coalesce(failure_reason,'-')||' linked='||(transaction_id IS NOT NULL) FROM receipts r JOIN inbound_messages m ON m.id=r.inbound_message_id ORDER BY m.provider_message_id"))
print("items:", psql("SELECT count(*) FROM transaction_items"), " extraction_runs:", psql("SELECT count(*) FROM extraction_runs"), " audit:", psql("SELECT count(*) FROM audit_logs WHERE action='expense.created_from_receipt'"))
print("replies:");   print(psql("SELECT left(m.provider_message_id,6)||' -> '||o.status FROM outbound_messages o JOIN inbound_messages m ON m.id=o.in_reply_to ORDER BY m.provider_message_id"))
print("ai_usage:", psql("SELECT calls FROM ai_usage"))

# force a re-run of the first message: must not create a second expense
psql("UPDATE inbound_messages SET status='received', received_at=now()-interval '5 minutes' WHERE provider_message_id='rc.1'")
time.sleep(70)
print("after forced re-run -> rc.1 expenses:", psql("SELECT count(*) FROM transactions t JOIN inbound_messages m ON m.id=t.source_message_id WHERE m.provider_message_id='rc.1'"),
      " receipts:", psql("SELECT count(*) FROM receipts r JOIN inbound_messages m ON m.id=r.inbound_message_id WHERE m.provider_message_id='rc.1'"),
      " status:", psql("SELECT status FROM inbound_messages WHERE provider_message_id='rc.1'"))
