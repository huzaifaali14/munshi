"""WhatsApp documents and voice notes through the signed webhook, with fake Graph (:4010) and fake OpenAI (:4011).
Start the API first:
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 \
  AI_PROVIDER=openai OPENAI_API_KEY=test OPENAI_BASE_URL=http://localhost:4011/v1 node apps/api/dist/main.js
Needs WHATSAPP_APP_SECRET=dev-app-secret."""
import hashlib, hmac, json, subprocess, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)

B = "http://localhost:4000/api/v1"
FROM = "923004445566"
blobs, captured = {}, []

class Graph(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send_json(self, obj):
        out = json.dumps(obj).encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def do_GET(self):
        if self.path.startswith("/blob/"):
            data = blobs[self.path.split("/")[-1]]; self.send_response(200); self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
        else:
            mid = self.path.split("/")[-1]; self.send_json({"url": f"http://localhost:4010/blob/{mid}", "file_size": len(blobs[mid])})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        captured.append(body["text"]["body"] if body.get("type") == "text" else json.dumps(body))
        self.send_json({"messages": [{"id": f"wamid.FAKE{len(captured)}"}]})

class OpenAi(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        if self.path.endswith("/audio/transcriptions"):
            text = raw.split(b"TRANSCRIPT:")[1].split(b"\r\n")[0].decode() if b"TRANSCRIPT:" in raw else ""
            out = {"text": text}
        else:  # chat: refuse to understand anything, which is a permanent "invalid" for receipts and analysis
            out = {"choices": [{"message": {"content": json.dumps({"nonsense": True})}}], "usage": {}}
        data = json.dumps(out).encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(data)

for port, h in ((4010, Graph), (4011, OpenAi)):
    threading.Thread(target=HTTPServer(("127.0.0.1", port), h).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

psql("DELETE FROM users WHERE google_sub='media'")
psql("INSERT INTO users(google_sub,email,name) VALUES ('media','media@x.com','M')")
uid = psql("SELECT id FROM users WHERE google_sub='media'")
psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Food','expense','system')")
link_wa(uid, FROM)

n = [0]
def say(text): return send("text", None, caption=text)
def send(kind, data, caption=None, filename=None):
    n[0] += 1; mid = f"media.{int(time.time())}.{n[0]}"; blobs[mid] = data; before = len(captured)
    m = {"from": FROM, "id": mid, "timestamp": str(int(time.time())), "type": kind, kind: {"id": mid} if kind != "text" else {"body": caption}}
    if caption and kind != "text": m[kind]["caption"] = caption
    if filename: m[kind]["filename"] = filename
    body = json.dumps({"object": "whatsapp_business_account", "entry": [{"changes": [{"field": "messages", "value": {"metadata": {"phone_number_id": "1"}, "messages": [m]}}]}]}).encode()
    sig = "sha256=" + hmac.new(b"dev-app-secret", body, hashlib.sha256).hexdigest()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp", body, {"content-type": "application/json", "x-hub-signature-256": sig}))
    for _ in range(150):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.5)
    return mid, captured[before:]
docs = lambda: int(psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND deleted_at IS NULL"))

pdf = b"%PDF-1.4\ncar insurance policy"
mid, r = send("document", pdf, filename="Car insurance.pdf")
check("a PDF without a caption is asked about, not saved", docs() == 0 and r and "1. Save it as a document" in r[0] and "2. Log it as an expense" in r[0], str(r))
mid, r = say("1")
check("PDF document saved to the vault", docs() == 1 and psql(f"SELECT title FROM documents WHERE user_id='{uid}'") == "Car insurance.pdf" and r and "Saved" in r[0], str(r))
check("queued for analysis", psql(f"SELECT analysis_status FROM documents WHERE user_id='{uid}'") == "pending")
mid, r = send("document", pdf, filename="copy.pdf")
mid, r = say("1")
check("same file is not saved twice", docs() == 1 and r and "already in your documents" in r[0], str(r))

jpeg = bytes([0xff, 0xd8, 0xff, 0xe0]) + b"fridge photo"
mid, r = send("image", jpeg, caption="save: Fridge warranty")
check("photo captioned 'save' goes to the vault", docs() == 2 and psql(f"SELECT title FROM documents WHERE user_id='{uid}' ORDER BY created_at DESC LIMIT 1") == "Fridge warranty" and "Saved" in r[0], str(r))
before = psql(f"SELECT count(*) FROM receipts WHERE user_id='{uid}'")
mid, r = send("image", bytes([0xff, 0xd8, 0xff, 0xe0]) + b"lunch receipt", caption="lunch")
check("other photos still go to the receipt reader", docs() == 2 and r and "Saved to your documents" not in r[0], str(r))

mid, r = send("document", b"<html><script>alert(1)</script></html>", filename="x.pdf")
check("HTML disguised as PDF is refused", docs() == 2 and r and "I can read PDF" in r[0], str(r))

mid, r = send("audio", b"OggS\x00\x02TRANSCRIPT:spent 700 on tea\r\n")
check("voice note becomes an expense", psql(f"SELECT amount_minor||':'||counterparty FROM transactions WHERE user_id='{uid}' AND source='whatsapp'") == "70000:tea", str(r))
check("reply echoes what was heard", r and r[0].startswith("🎙 “spent 700 on tea”") and "Saved expense" in r[0], str(r))
check("transcript stored for retries", psql(f"SELECT text FROM inbound_messages WHERE provider_message_id='{mid}'") == "spent 700 on tea")
check("voice note counted against the AI limit", int(psql(f"SELECT coalesce(sum(calls),0) FROM ai_usage WHERE user_id='{uid}'")) >= 1)

mid, r = send("audio", b"OggS\x00\x02TRANSCRIPT:\r\n")
check("silent voice note is reported", r and "couldn't hear anything" in r[0], str(r))
mid, r = send("audio", b"not audio at all")
check("non-audio bytes are refused", r and "couldn't play" in r[0], str(r))
