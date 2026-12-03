"""Asking for a saved document on WhatsApp sends the file back. The agent is a scripted fake; the database, document
lookup, file storage and the WhatsApp media upload + send (against a fake Graph API) are real. Start the API first:
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 \\
  AI_PROVIDER=openai OPENAI_API_KEY=test OPENAI_BASE_URL=http://localhost:4011/v1 node apps/api/dist/main.js"""
import base64, json, re, struct, subprocess, threading, time, urllib.request, zlib
from http.server import BaseHTTPRequestHandler, HTTPServer

B = "http://localhost:4000/api/v1"
A_WA, B_WA = "923009990001", "923009990002"
texts, uploads, files = [], [], []

class Graph(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send_json(self, obj):
        out = json.dumps(obj).encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        if self.path.endswith("/media"):  # multipart upload: keep what was uploaded
            name = re.search(rb'filename="([^"]*)"', raw); mime = re.search(rb'name="type"\r\n\r\n([^\r]*)', raw)
            uploads.append({"filename": name.group(1).decode() if name else None, "type": mime.group(1).decode() if mime else None, "size": len(raw)})
            return self.send_json({"id": f"media.{len(uploads)}"})
        body = json.loads(raw)
        if body.get("type") == "text": texts.append(body["text"]["body"])
        else: files.append(body)
        self.send_json({"messages": [{"id": f"wamid.F{len(texts) + len(files)}"}]})

def call(i, name, args): return {"id": f"call_{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
SCRIPT = {
    "its a dcoument": [("save_photo_as_document", {"name": "National Identity Card"})],
    "send me my id card": [("send_document", {"query": "id card"})],
    "show my warranty": [("send_document", {"query": "warranty"})],
    "send my documents": [("send_document", {"query": "documents"})],
    "send my scan": [("send_document", {"query": "scan"})],
    "send my passport": [("send_document", {"query": "passport"})],
}
class OpenAI(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["content-length"])))
        msgs = req["messages"]
        if not req.get("tools"):  # document reader: nothing useful
            msg = {"role": "assistant", "content": json.dumps({"document_type": None})}
        elif any(m["role"] == "tool" for m in msgs):
            msg = {"role": "assistant", "content": None}
        else:
            user = [m for m in msgs if m["role"] == "user"][-1]["content"].lower()
            calls = SCRIPT.get(user, [])
            msg = {"role": "assistant", "content": None, "tool_calls": [call(i, n, a) for i, (n, a) in enumerate(calls)]} if calls else {"role": "assistant", "content": "ok"}
        out = json.dumps({"id": "x", "model": "fake", "choices": [{"index": 0, "message": msg, "finish_reason": "stop"}], "usage": {"prompt_tokens": 1, "completion_tokens": 1}}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)

for port, h in ((4010, Graph), (4011, OpenAI)):
    threading.Thread(target=HTTPServer(("localhost", port), h).serve_forever, daemon=True).start()

def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
def link_wa(uid, wa): subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa], check=True)
fails = [0]
def check(name, cond, extra=""):
    if not cond: fails[0] += 1
    print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra and not cond else ""))
def png(seed):
    def chunk(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00" + bytes([seed, 7, 9]))) + chunk(b"IEND", b"")

seq = [0]
def send(wa, text, image=None, reply_to=None):
    seq[0] += 1; mid = f"sd.{int(time.time())}.{seq[0]}"; t0, u0, f0 = len(texts), len(uploads), len(files)
    body = {"from": wa, "id": mid, **({"text": text} if text else {})}
    if reply_to: body["reply_to"] = reply_to
    if image: body["image_base64"] = base64.b64encode(image).decode()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps(body).encode(), {"content-type": "application/json"}))
    for _ in range(150):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.1)
    time.sleep(0.6)
    return "\n".join(texts[t0:]), uploads[u0:], files[f0:]

psql("DELETE FROM users WHERE google_sub LIKE 'sd-%'")
users = {}
for n, wa in (("a", A_WA), ("b", B_WA)):
    psql(f"INSERT INTO users(google_sub,email,name,timezone) VALUES ('sd-{n}','sd-{n}@x.com','{n}','Asia/Karachi')")
    users[n] = psql(f"SELECT id FROM users WHERE google_sub='sd-{n}'"); link_wa(users[n], wa)

send(A_WA, "save ID card", png(1))
send(A_WA, "save Passport scan", png(2))
send(A_WA, "save Fridge warranty", png(3))
check("three documents saved", psql(f"SELECT count(*) FROM documents WHERE user_id='{users['a']}'") == "3")

r, up, fl = send(A_WA, "send me my id card")
check("asking for the ID card sends exactly one file", len(up) == 1 and len(fl) == 1, f"{r} {up} {fl}")
check("the file is the ID card photo, uploaded then sent as an image", up and up[0]["filename"] == "ID card" and up[0]["type"] == "image/png" and fl and fl[0].get("type") == "image" and fl[0]["image"]["id"] == "media.1", f"{up} {fl}")
check("reply names what is being sent", "Sending “ID card”" in r, r)
check("the file went to the asking user", fl and fl[0]["to"] == A_WA)
check("send recorded as an outbound document", psql(f"SELECT count(*) FROM outbound_messages WHERE entity_type='document' AND status='sent' AND user_id='{users['a']}'") == "1")

r, up, fl = send(A_WA, "show my warranty")
check("warranty found by its name", len(fl) == 1 and up[0]["filename"] == "Fridge warranty", f"{r} {up}")

r, up, fl = send(A_WA, "send my documents")
check("a vague request lists matches and sends nothing", len(fl) == 0, f"{r} {fl}")

r, up, fl = send(A_WA, "send my scan")
check("one name match is sent even if other documents could match", len(fl) == 1 and up[0]["filename"] == "Passport scan", f"{r} {up}")

r, up, fl = send(B_WA, "send me my id card")
check("another user's documents are never sent", len(fl) == 0 and len(up) == 0 and "couldn't find" in r, f"{r} {up}")

docs = lambda: psql(f"SELECT string_agg(title, ',' ORDER BY created_at) FROM documents WHERE user_id='{users['b']}'")
r, _, _ = send(B_WA, "id front document", png(4))
check("a caption naming a document saves it, not a receipt", docs() == "id front" and "Saved" in r, f"{docs()} {r}")
r, _, _ = send(B_WA, "", png(5))
check("a photo without a caption asks with numbered options and saves nothing", all(f"{i}. " in r for i in (1, 2, 3, 4)) and docs() == "id front", r)
r, _, _ = send(B_WA, "its a document")
check("saying it is a document saves the waiting photo", docs() == "id front,Photo", f"{docs()} {r}")
r, _, _ = send(B_WA, "lunch", png(6))
r, _, _ = send(B_WA, "its a dcoument")
check("a typo goes to the agent, which saves it; a made-up name is dropped", docs() == "id front,Photo,lunch", f"{docs()} {r}")
r, _, _ = send(B_WA, "save it under documents")
check("saving the same photo twice is recognised", "already in your documents" in r and docs() == "id front,Photo,lunch", r)
r, _, _ = send(A_WA, "save it as secret")
check("a follow-up never takes another user's photo", psql(f"SELECT count(*) FROM documents WHERE user_id='{users['a']}'") == "3", r)

LINK = "https://youtu.be/3uZhEvStOqU?si=oWQ5eByRSH0RH6VS"
notes = lambda: psql(f"SELECT string_agg(coalesce(title,'-') || '=' || content, ',' ORDER BY created_at) FROM notes WHERE user_id='{users['b']}' AND deleted_at IS NULL")
r, _, _ = send(B_WA, LINK)
check("a bare link is offered to be kept", "save it" in r and notes() == "", r)
r, _, _ = send(B_WA, "Save it as docs")
check("save it as docs after a link saves the link, not an older photo", notes() == f"-={LINK}" and docs() == "id front,Photo,lunch", f"{notes()} {docs()} {r}")
r, _, _ = send(B_WA, f"Save this link as Upwork tips\n{LINK}")
check("a link in the same message is saved under its name", notes() == f"-={LINK},Upwork tips={LINK}" and "Upwork tips" in r, f"{notes()} {r}")
send(B_WA, "undo")
check("undo removes the saved link", notes() == f"-={LINK}", notes())
r, _, _ = send(A_WA, "save it as docs")
check("another user's link is never saved", psql(f"SELECT count(*) FROM notes WHERE user_id='{users['a']}'") == "0", r)
r, _, _ = send(B_WA, "", png(8)); r, _, _ = send(B_WA, "1 Degree")
check("a photo sent after the link is what gets saved", docs() == "id front,Photo,lunch,Degree" and notes() == f"-={LINK}", f"{docs()} {notes()} {r}")

send(B_WA, "", png(9)); r, _, _ = send(B_WA, "", png(10))
check("photos sent together are asked about together", "these 2 files" in r, r)
first = psql(f"SELECT o.provider_message_id FROM outbound_messages o JOIN inbound_messages m ON m.id=o.in_reply_to WHERE m.user_id='{users['b']}' AND m.message_type='image' ORDER BY m.seq DESC OFFSET 1 LIMIT 1")
r, _, _ = send(B_WA, "1 Degree copy", reply_to=first)
check("swiping to reply answers for that photo only", docs().endswith(",Degree,Degree copy"), f"{docs()} {r}")
r, _, _ = send(A_WA, "1")
check("a number never touches another user's photo", psql(f"SELECT count(*) FROM documents WHERE user_id='{users['a']}'") == "3", r)
r, _, _ = send(B_WA, "4")
check("4 saves nothing", "didn't save" in r and docs().endswith(",Degree copy"), f"{docs()} {r}")
r, _, _ = send(B_WA, "1")
check("a closed question is not answered again", docs().endswith(",Degree copy"), f"{docs()} {r}")

print(f"\n{'ALL PASS' if fails[0] == 0 else str(fails[0]) + ' FAILED'}")
