"""Files and voice notes through the real local reader (apps/reader), with fake Graph (:4010) and fake OpenAI (:4011).
The fake OpenAI records whether it was sent plain text or the file itself. Usage: reader.py SAMPLES_DIR
(receipt.jpg total 2,530.00 style, blurred.jpg, scan.pdf, a.docx, voice.ogg). Start the reader on :4020 and the API with
  READER_URL=http://localhost:4020 plus the variables listed in whatsapp_media.py."""
import base64, hashlib, os, sys, hmac, json, subprocess, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)

B = "http://localhost:4000/api/v1"
FROM = "923004445577"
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


D = sys.argv[1]
load = lambda f: open(os.path.join(D, f), "rb").read()
chats, transcriptions = [], []

class OpenAi(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        if self.path.endswith("/audio/transcriptions"):
            transcriptions.append(1); out = {"text": "paid"}
        else:
            req = json.loads(raw); user = [m for m in req["messages"] if m["role"] == "user"][-1]["content"]
            if req.get("tools"): content = "Okay."
            else:
                chats.append("file" if "base64," in json.dumps(user) else "text")
                content = json.dumps({"document_type": "other", "title": None, "expiry_date": None, "total": os.environ["TOTAL"], "merchant": "Shop", "currency": "PKR", "transaction_date": time.strftime("%Y-%m-%d"), "confidence": {"merchant": 0.95, "transaction_date": 0.95, "currency": 0.95, "total": 0.95}})
            out = {"choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}], "usage": {}}
        data = json.dumps(out).encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(data)

for port, h in ((4010, Graph), (4011, OpenAi)):
    threading.Thread(target=HTTPServer(("localhost", port), h).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def check(name, cond, extra=""): print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))

psql("DELETE FROM users WHERE google_sub='reader'")
psql("INSERT INTO users(google_sub,email,name) VALUES ('reader','reader@x.com','M')")
uid = psql("SELECT id FROM users WHERE google_sub='reader'")
psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Food','expense','system')")
link_wa(uid, FROM)

n = [0]
def say(text): return send("text", None, caption=text)
def send(kind, data, caption=None, filename=None):
    n[0] += 1; mid = f"reader.{int(time.time())}.{n[0]}"; blobs[mid] = data; before = len(captured)
    m = {"from": FROM, "id": mid, "timestamp": str(int(time.time())), "type": kind, kind: {"id": mid} if kind != "text" else {"body": caption}}
    if caption and kind != "text": m[kind]["caption"] = caption
    if filename: m[kind]["filename"] = filename
    body = json.dumps({"object": "whatsapp_business_account", "entry": [{"changes": [{"field": "messages", "value": {"metadata": {"phone_number_id": "1"}, "messages": [m]}}]}]}).encode()
    sig = "sha256=" + hmac.new(b"dev-app-secret", body, hashlib.sha256).hexdigest()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp", body, {"content-type": "application/json", "x-hub-signature-256": sig}))
    for _ in range(900):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.5)
    return mid, captured[before:]
docs = lambda: int(psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND deleted_at IS NULL"))


_, r = send("image", load("receipt.jpg"), caption="groceries")
check("a clear receipt is read from text alone", chats == ["text"] and r and "Saved" in r[0], f"{chats} {r}")
check("the run is marked as read locally", psql(f"SELECT provider FROM extraction_runs WHERE user_id='{uid}'") == "reader+openai")
chats.clear()
_, r = send("image", load("blurred.jpg"), caption="groceries again")
check("a blurred receipt is sent as a photo", chats == ["file"], f"{chats} {r}")
chats.clear()
for f, word in (("scan.pdf", None), ("a.docx", None)):
    _, r = send("document", load(f), caption="save " + f, filename=f)
    check(f"{f} is saved", r and "Saved" in r[0], str(r))
for _ in range(60):
    if psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND analysis_status='done'") == "2": break
    time.sleep(1)
check("a scanned PDF and a Word file are both read and searchable", psql(f"SELECT count(*) FROM documents WHERE user_id='{uid}' AND analysis_status='done' AND length(extracted_text) > 20") == "2" and chats == ["text", "text"], f"{chats}")
t = time.time(); mid, r = send("audio", load("voice.ogg"))
heard = psql(f"SELECT text FROM inbound_messages WHERE provider_message_id='{mid}'")
check("a voice note is transcribed without the paid service", transcriptions == [] and "bank" in heard.lower(), f"{heard} {r}")
print(f"heard in {time.time() - t:.0f}s: {heard}")
