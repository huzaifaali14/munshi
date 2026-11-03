"""Sends receipt images through the real pipeline with the real AI provider and prints what was saved.
Costs a few cents per image. Start the API with a fake Graph and the real OpenAI key from .env:
  GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1 node apps/api/dist/main.js
Usage: receipts_live.py <image.png> [...]    (expects an empty database)"""
import base64, json, subprocess, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

B = "http://localhost:4000/api/v1"; WA = "923005550099"; captured = []
class Fake(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"]))); captured.append(body["text"]["body"] if body.get("type") == "text" else json.dumps(body))
        out = json.dumps({"messages": [{"id": f"wamid.F{len(captured)}"}]}).encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
threading.Thread(target=HTTPServer(("localhost", 4010), Fake).serve_forever, daemon=True).start()
def psql(q): return subprocess.run(["docker","compose","exec","-T","postgres","psql","-U","munshi","-d","munshi","-At","-c",q],capture_output=True,text=True).stdout.strip()
psql("INSERT INTO users(google_sub,email,name) VALUES ('rl','rl@x.com','R')")
uid = psql("SELECT id FROM users WHERE google_sub='rl'")
psql(f"INSERT INTO categories(user_id,name,kind,created_by) VALUES ('{uid}','Groceries','expense','system'),('{uid}','Food','expense','system'),('{uid}','Other','expense','system')")
subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, WA], check=True)
for i, path in enumerate(sys.argv[1:]):
    mid = f"rl.{int(time.time())}.{i}"; before = len(captured)
    img = base64.b64encode(open(path, "rb").read()).decode()
    urllib.request.urlopen(urllib.request.Request(B + "/webhooks/whatsapp/test", json.dumps({"from": WA, "id": mid, "image_base64": img}).encode(), {"content-type": "application/json"}))
    for _ in range(300):
        if psql(f"SELECT status FROM inbound_messages WHERE provider_message_id='{mid}'") not in ("received", "processing", ""): break
        time.sleep(0.2)
    time.sleep(0.5)
    print(f"\n== {path}\nstatus: {psql(f'SELECT status||chr(32)||coalesce(error,chr(45)) FROM inbound_messages WHERE provider_message_id=chr(39)||chr(39)||chr(39)') if False else psql(f'''SELECT status || ' ' || coalesce(error,'-') FROM inbound_messages WHERE provider_message_id='{mid}' ''')}")
    print("saved:", psql(f"SELECT counterparty||' · '||currency||' '||amount_minor||' minor · '||status||' · '||occurred_on FROM transactions WHERE source_message_id=(SELECT id FROM inbound_messages WHERE provider_message_id='{mid}')") or "(nothing saved)")
    print("model said:", psql(f"SELECT output_json->>'total_minor'||' (total minor); warnings='||(output_json->'warnings')::text FROM extraction_runs ORDER BY created_at DESC LIMIT 1"))
    print("reply:", " | ".join(captured[before:]))
