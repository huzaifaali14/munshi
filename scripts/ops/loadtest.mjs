#!/usr/bin/env node
// Load test: dashboard reads plus a WhatsApp webhook burst, then checks nothing was lost, duplicated or left stuck.
//
//   pnpm --filter @munshi/api load:seed 25 /tmp/munshi-load.json      # creates users, sessions and linked numbers (dev only)
//   (start the API with THROTTLE_LIMIT=100000 and the fake or real WhatsApp/OpenAI settings you want to test)
//   node scripts/ops/loadtest.mjs /tmp/munshi-load.json [--read-seconds 20] [--read-concurrency 20] [--messages 8]
//
// Needs WHATSAPP_APP_SECRET=dev-app-secret on the API, docker compose Postgres (for the final accounting), Node 22.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
if (!file) { console.error("usage: loadtest.mjs <seed.json> [--read-seconds N] [--read-concurrency N] [--messages N]"); process.exit(2); }

const API = process.env.API ?? "http://localhost:4000/api/v1";
const SECRET = process.env.WHATSAPP_APP_SECRET ?? "dev-app-secret";
const READ_SECONDS = opt("read-seconds", 20), READ_CONC = opt("read-concurrency", 20), PER_USER = opt("messages", 8);
const users = JSON.parse(readFileSync(file, "utf8")).users;

const pct = (xs, p) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const stats = (name, xs, statuses) => {
  const bad = Object.entries(statuses).filter(([k]) => !k.startsWith("2")).map(([k, v]) => `${k}:${v}`).join(" ") || "none";
  console.log(`${name.padEnd(22)} n=${String(xs.length).padStart(6)}  p50=${pct(xs, 50).toFixed(0)}ms  p95=${pct(xs, 95).toFixed(0)}ms  p99=${pct(xs, 99).toFixed(0)}ms  non-2xx: ${bad}`);
};
const psql = (q) => execFileSync("docker", ["compose", "exec", "-T", "postgres", "psql", "-U", "munshi", "-d", "munshi", "-At", "-c", q], { encoding: "utf8" }).trim();
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  " + detail}`); };

// ---------- phase 1: dashboard reads ----------
const readPaths = ["/reports/summary", "/expenses?limit=50", "/notes", "/tasks", "/reminders", "/documents", "/reports/trends?months=6"];
const readLat = [], readStatus = {};
const readUntil = Date.now() + READ_SECONDS * 1000;
await Promise.all(Array.from({ length: READ_CONC }, async (_, w) => {
  let i = w;
  while (Date.now() < readUntil) {
    const u = users[i % users.length], path = readPaths[i++ % readPaths.length];
    const t = performance.now();
    const res = await fetch(API + path, { headers: { cookie: `munshi_session=${u.token}` } }).catch(() => ({ status: 0, arrayBuffer: async () => {} }));
    await res.arrayBuffer();
    readLat.push(performance.now() - t); readStatus[res.status] = (readStatus[res.status] ?? 0) + 1;
  }
}));
console.log(`\n-- dashboard reads: ${READ_CONC} workers for ${READ_SECONDS}s (${(readLat.length / READ_SECONDS).toFixed(0)} req/s)`);
stats("GET (mixed)", readLat, readStatus);

// ---------- phase 2: webhook burst ----------
const run = Date.now().toString(36);
const before = Number(psql("SELECT count(*) FROM inbound_messages"));
const txBefore = Number(psql("SELECT count(*) FROM transactions WHERE source = 'whatsapp'"));
const sent = [];
const post = (u, id, text) => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, messages: [{ from: u.wa, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }] });
  const sig = "sha256=" + createHmac("sha256", SECRET).update(body).digest("hex");
  return fetch(API + "/webhooks/whatsapp", { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, body });
};
const ackLat = [], ackStatus = {};
const t0 = Date.now();
await Promise.all(users.map(async (u, ui) => {
  for (let m = 0; m < PER_USER; m++) {
    const id = `load.${run}.${ui}.${m}`;
    const text = m % 2 === 0 ? `spent ${100 + m} on load${m}` : `note: load test note ${ui}-${m}`;
    const t = performance.now();
    const res = await post(u, id, text).catch(() => ({ status: 0 }));
    ackLat.push(performance.now() - t); ackStatus[res.status] = (ackStatus[res.status] ?? 0) + 1;
    sent.push({ id, expenseish: m % 2 === 0 });
  }
}));
const sendMs = Date.now() - t0;
console.log(`\n-- webhook burst: ${users.length} users x ${PER_USER} messages in ${(sendMs / 1000).toFixed(1)}s (${(sent.length / (sendMs / 1000)).toFixed(0)} msg/s accepted)`);
stats("webhook ack", ackLat, ackStatus);

// wait until every message of this run has a final status
const ids = sent.map((s) => `'${s.id}'`).join(",");
let pending = sent.length, waited = 0;
for (; waited < 120; waited++) {
  pending = Number(psql(`SELECT count(*) FROM inbound_messages WHERE provider_message_id IN (${ids}) AND status IN ('received','processing')`));
  if (pending === 0) break;
  await new Promise((r) => setTimeout(r, 1000));
}
const finalRows = psql(`SELECT status, count(*) FROM inbound_messages WHERE provider_message_id IN (${ids}) GROUP BY status`).split("\n").filter(Boolean);
console.log(`all messages settled ${pending === 0 ? "in" : "NOT within"} ${(sendMs / 1000 + waited).toFixed(1)}s after the first send; final: ${finalRows.join("  ")}`);

// ---------- phase 3: replay ----------
const replayStatus = {};
await Promise.all(sent.slice(0, Math.min(40, sent.length)).map(async (s, i) => {
  const res = await post(users[Number(s.id.split(".")[2])], s.id, "spent 999 on replay").catch(() => ({ status: 0 }));
  replayStatus[res.status] = (replayStatus[res.status] ?? 0) + 1;
}));
await new Promise((r) => setTimeout(r, 2000));

// ---------- accounting ----------
const rows = Number(psql(`SELECT count(*) FROM inbound_messages WHERE provider_message_id IN (${ids})`));
const expectedExpenses = sent.filter((s) => s.expenseish).length;
const txs = Number(psql("SELECT count(*) FROM transactions WHERE source = 'whatsapp'")) - txBefore;
const replayed = Number(psql("SELECT count(*) FROM transactions WHERE source = 'whatsapp' AND counterparty = 'replay'"));
const fiveXX = Object.entries({ ...readStatus, ...ackStatus }).filter(([k]) => k.startsWith("5") || k === "0").reduce((n, [, v]) => n + v, 0);
const stuck = Number(psql("SELECT count(*) FROM inbound_messages WHERE (status='received' AND received_at < now() - interval '2 minutes') OR (status='processing' AND received_at < now() - interval '5 minutes')"));
console.log("");
check("no 5xx or network errors", fiveXX === 0, `${fiveXX} failed`);
check("every webhook was accepted", (ackStatus[200] ?? 0) === sent.length, JSON.stringify(ackStatus));
check("every message stored exactly once", rows === sent.length && Number(psql("SELECT count(*) FROM inbound_messages")) - before === sent.length, `rows=${rows} sent=${sent.length}`);
check("every message reached a final status", pending === 0);
check("no message ended in failed", !finalRows.some((r) => r.startsWith("failed")), finalRows.join(" "));
check("one expense per expense message", txs === expectedExpenses, `expected ${expectedExpenses}, got ${txs}`);
check("replays created nothing", replayed === 0 && (replayStatus[200] ?? 0) === Math.min(40, sent.length), `replayed=${replayed} ${JSON.stringify(replayStatus)}`);
check("nothing left stuck", stuck === 0, `${stuck} stuck`);
check(`read p95 under ${process.env.READ_P95_MS ?? 300}ms`, pct(readLat, 95) < Number(process.env.READ_P95_MS ?? 300), `${pct(readLat, 95).toFixed(0)}ms`);
check(`webhook ack p95 under ${process.env.ACK_P95_MS ?? 500}ms`, pct(ackLat, 95) < Number(process.env.ACK_P95_MS ?? 500), `${pct(ackLat, 95).toFixed(0)}ms`);
process.exit(results.every(Boolean) ? 0 : 1);
