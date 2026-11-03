"""Notes, tasks, reminders API plus the reminder scheduler's delivery paths. Takes ~40s (scheduler tick)."""
import hashlib, json, subprocess, time, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone
def link_wa(uid, wa, mode=""):  # fixture: the number is stored encrypted, so it must be written by the app's own code
    subprocess.run(["pnpm", "--filter", "@munshi/api", "--silent", "wa:link", uid, wa, *([mode] if mode else [])], check=True)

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
iso = lambda dt: dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")

users = {}
for n in "abcd":
    psql(f"INSERT INTO users(google_sub,email,name) VALUES ('org-{n}','org-{n}@x.com','{n}') ON CONFLICT DO NOTHING")
    uid = psql(f"SELECT id FROM users WHERE google_sub='org-{n}'"); tok = f"org-token-{n}-123"
    psql(f"INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES ('{uid}','{hashlib.sha256(tok.encode()).hexdigest()}',now()+interval '1 day')")
    users[n] = (uid, tok)
A, Bt = users["a"][1], users["b"][1]

# ---------- notes ----------
s, n1 = req("POST", "/notes", A, {"title": "Budget ideas", "content": "Review the quarterly budget with Sam", "tags": ["Work", "work", "finance"]})
check("note create (tags normalised + deduped)", s in (200,201) and n1["tags"]==["work","finance"], str(n1))
s, n2 = req("POST", "/notes", A, {"content": "Buy milk and eggs", "tags": ["home"]})
s, n3 = req("POST", "/notes", A, {"content": "Call the plumber about the leak"})
s, r = req("GET", "/notes?q=budget", A); check("full-text search finds note", len(r["items"])==1 and r["items"][0]["id"]==n1["id"], str(r))
s, r = req("GET", "/notes?q=quarterly+budgets", A); check("search stems words", len(r["items"])==1)
s, r = req("GET", "/notes?tag=home", A); check("filter by tag", [i["id"] for i in r["items"]]==[n2["id"]])
s, p = req("PATCH", f"/notes/{n3['id']}", A, {"version": n3["version"], "pinned": True})
check("pin note", s==200 and p["pinned"] is True)
s, r = req("GET", "/notes", A); check("pinned note listed first", r["items"][0]["id"]==n3["id"])
s, pg1 = req("GET", "/notes?limit=2", A); s, pg2 = req("GET", f"/notes?limit=2&cursor={pg1['next_cursor']}", A)
ids = [i["id"] for i in pg1["items"]+pg2["items"]]
check("note pagination", len(ids)==3==len(set(ids)) and pg2["next_cursor"] is None)
s, a = req("PATCH", f"/notes/{n2['id']}", A, {"version": n2["version"], "archived": True}); check("archive note", s==200 and a["archived"])
s, r = req("GET", "/notes", A); check("archived hidden from default list", n2["id"] not in [i["id"] for i in r["items"]])
s, r = req("GET", "/notes?archived=true", A); check("archived list", [i["id"] for i in r["items"]]==[n2["id"]])
s, c = req("PATCH", f"/notes/{n1['id']}", A, {"version": 99, "content": "x"}); check("stale note version -> 409", s==409)
s, _ = req("GET", f"/notes/{n1['id']}", Bt); check("other user cannot read note", s==404)
s, _ = req("PATCH", f"/notes/{n1['id']}", Bt, {"version": 1, "content": "hacked"}); check("other user cannot edit note", s==404)
s, r = req("GET", "/notes?q=budget", Bt); check("other user's search sees nothing", r["items"]==[])
s, _ = req("POST", "/notes", A, {"content": "   "}); check("blank note -> 400", s==400)
s, _ = req("DELETE", f"/notes/{n3['id']}", A); check("delete note", s==204)

# ---------- tasks ----------
due = iso(datetime.now(timezone.utc) + timedelta(days=2))
s, t = req("POST", "/tasks", A, {"title": "Submit report", "due_at": due})
check("task create (default tz from user)", s in (200,201) and t["timezone"]=="Asia/Karachi" and t["status"]=="open", str(t))
s, d = req("PATCH", f"/tasks/{t['id']}", A, {"version": t["version"], "status": "done"})
check("complete task sets completed_at", s==200 and d["status"]=="done" and d["completed_at"])
s, r = req("GET", "/tasks?status=open", A); check("open filter excludes done", r==[])
s, o = req("PATCH", f"/tasks/{t['id']}", A, {"version": d["version"], "status": "open"}); check("reopen clears completed_at", o["completed_at"] is None)
s, _ = req("POST", "/tasks", A, {"title": "x", "timezone": "Mars/Base"}); check("unknown tz -> 422", s==422)
s, _ = req("GET", f"/tasks/{t['id']}", Bt); check("other user cannot read task", s==404)

# ---------- reminder validation ----------
future = lambda secs: iso(datetime.now(timezone.utc) + timedelta(seconds=secs))
s, _ = req("POST", "/reminders", A, {"title": "x", "scheduled_at": iso(datetime.now(timezone.utc) - timedelta(hours=1))}); check("past reminder -> 422", s==422)
s, _ = req("POST", "/reminders", A, {"title": "x", "scheduled_at": future(60), "recurrence_rule": "FREQ=HOURLY"}); check("bad rrule -> 422", s==422)
s, _ = req("POST", "/reminders", A, {"title": "x", "scheduled_at": future(60), "timezone": "Nope/Zone"}); check("bad tz -> 422", s==422)
s, _ = req("POST", "/reminders", A, {"title": "x", "scheduled_at": "tomorrow"}); check("non-ISO time -> 400", s==400)
s, _ = req("POST", "/reminders", A, {"title": "x", "scheduled_at": future(60), "task_id": users["b"][0]}); check("foreign task id -> 422", s==422)

# ---------- scheduler: three delivery paths ----------
for n, mode in (("a", ""), ("c", "stale"), ("d", "stale")):
    link_wa(users[n][0], f"9230000000{ord(n)}", mode)
psql(f"INSERT INTO user_consents(user_id,channel,purpose) VALUES ('{users['d'][0]}','whatsapp','reminder_templates')")
psql("UPDATE message_templates SET status='approved' WHERE name='munshi_reminder'")

r_a = req("POST", "/reminders", A, {"title": "Pay rent", "scheduled_at": future(3)})[1]
r_rec = req("POST", "/reminders", A, {"title": "Stand-up", "scheduled_at": future(3), "recurrence_rule": "FREQ=DAILY"})[1]
r_c = req("POST", "/reminders", users["c"][1], {"title": "No consent", "scheduled_at": future(3)})[1]
r_d = req("POST", "/reminders", users["d"][1], {"title": "With consent", "scheduled_at": future(3)})[1]
r_cancel = req("POST", "/reminders", A, {"title": "Cancelled", "scheduled_at": future(3)})[1]
s, _ = req("DELETE", f"/reminders/{r_cancel['id']}", A); check("cancel reminder", s==204)
check("reminder stored with user's tz", r_a["timezone"]=="Asia/Karachi" and r_a["next_fire_at"]==r_a["scheduled_at"])

print("waiting for scheduler tick (up to 40s)...")
for _ in range(40):
    if psql("SELECT count(*) FROM reminders WHERE next_fire_at <= now() AND status='active'")=="0" and psql("SELECT count(*) FROM reminder_deliveries")!="0": break
    time.sleep(1)
time.sleep(2)

def deliveries(rid): return psql(f"SELECT string_agg(channel||':'||status, ',' ORDER BY channel) FROM reminder_deliveries WHERE reminder_id='{rid}'")
check("in-window user -> free-form WhatsApp (+ dashboard fallback as nothing could be sent)", deliveries(r_a["id"])=="dashboard:pending_user,whatsapp_service:not_sent", deliveries(r_a["id"]))
check("out of window, no consent -> dashboard only", deliveries(r_c["id"])=="dashboard:pending_user", deliveries(r_c["id"]))
check("out of window + consent + approved template -> template send", deliveries(r_d["id"])=="dashboard:pending_user,whatsapp_template:not_sent", deliveries(r_d["id"]))
check("template send recorded as template message", psql(f"SELECT send_mode FROM outbound_messages WHERE entity_id='{r_d['id']}'")=="template")
check("cancelled reminder never fires", deliveries(r_cancel["id"])=="")
check("one-time reminder completed", psql(f"SELECT status||':'||(next_fire_at IS NULL) FROM reminders WHERE id='{r_a['id']}'")=="completed:true")
check("recurring reminder re-armed for tomorrow", psql(f"SELECT status||':'||(next_fire_at > now() + interval '20 hours')||':'||(last_fired_at IS NOT NULL) FROM reminders WHERE id='{r_rec['id']}'")=="active:true:true")
check("one fire per reminder (no duplicates)", psql(f"SELECT count(*) FROM reminder_deliveries WHERE reminder_id='{r_a['id']}' AND channel='whatsapp_service'")=="1")

s, inbox = req("GET", "/reminders/inbox", A); titles = sorted(i["title"] for i in inbox)
check("dashboard inbox lists undelivered reminders", titles==["Pay rent","Stand-up"], str(titles))
s, _ = req("POST", f"/reminders/inbox/{inbox[0]['id']}/dismiss", Bt); check("other user cannot dismiss", s==404)
s, _ = req("POST", f"/reminders/inbox/{inbox[0]['id']}/dismiss", A); check("dismiss inbox item", s==204)
s, inbox = req("GET", "/reminders/inbox", A); check("dismissed item gone", len(inbox)==1)
s, rl = req("GET", "/reminders?status=active", A); check("active list = recurring only", [r["title"] for r in rl]==["Stand-up"], str(rl))
s, up = req("PATCH", f"/reminders/{r_a['id']}", A, {"version": req("GET","/reminders?status=completed",A)[1][0]["version"], "scheduled_at": future(3600)})
check("rescheduling re-arms a completed reminder", s==200 and up["status"]=="active", str(up))

# consent endpoint
s, _ = req("PATCH", "/whatsapp/consents", users["c"][1], {"reminder_templates": True}); check("consent grant -> 204", s==204)
s, st = req("GET", "/whatsapp/status", users["c"][1]); check("status reflects consent", st["reminder_templates"] is True)
s, _ = req("PATCH", "/whatsapp/consents", users["c"][1], {"reminder_templates": False}); s, st = req("GET", "/whatsapp/status", users["c"][1]); check("consent revoked", st["reminder_templates"] is False)
s, _ = req("PATCH", "/whatsapp/consents", Bt, {"reminder_templates": True}); check("consent needs a linked number -> 409", s==409)
