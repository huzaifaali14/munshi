# Status against the specification

Legend: **Verified** = exercised by an automated test or smoke script in this repository. **Built** = implemented but not yet exercised against the real external service. **Open** = not built.

Everything below was verified against a local stack with simulated WhatsApp and a mock AI provider. **Nothing has run against real Meta or a real AI model yet.**

## Acceptance criteria

| ID | Criterion | Status |
|---|---|---|
| AC-01 | Verified user sends a receipt and gets a response | Verified with the simulator and a fake Graph API. Built for real Meta. |
| AC-02 | High-confidence receipt creates exactly one expense with its image | Verified (mock extraction). Real extraction accuracy is unmeasured. |
| AC-03 | Low-confidence or invalid receipts go to review, not silent errors | Verified (policy unit tests + smoke). Thresholds are placeholders until calibrated. |
| AC-04 | Replayed webhooks and retried jobs create no duplicates | Verified (replay, forced re-run, retry endpoint). |
| AC-05 | Natural-language note saved and retrievable | Verified for explicit commands (`note: …`). Free-form language needs an AI provider. |
| AC-06 | Income, expenses, budgets, goals correct in the dashboard | Verified (API) and checked in the browser. |
| AC-07 | Reminder uses the user's time zone and WhatsApp rules | Verified (DST-safe recurrence, window/template/dashboard paths). Template approval pending at Meta. |
| AC-08 | Multi-intent message creates independent records, no duplicates | Verified with explicit commands and model-shaped payloads; not with a real model. |
| AC-09 | Monthly reports reconcile with transactions | Verified against hand-computed values and raw rows. |
| AC-10 | Editing an amount corrects reports | Verified. |
| AC-11 | One user cannot reach another's records, files or exports | Verified for every API area plus row-level security tests. |
| AC-12 | Failed jobs visible, retryable, monitored | Visible and retryable: verified. **Monitoring and alerting: open.** |
| AC-13 | Export and account deletion | Verified, including purge after retention. Export is JSON data only (receipt images stay in the app). |
| AC-14 | Webhook, auth, authz, upload and rate-limit security tests | Signatures, auth, authz, upload type/size and rate limits verified. Security headers (API and web) are set. **Open:** prompt-injection tests (needs a real model), a full nonce-based CSP for the web app, independent security review. |
| AC-15 | Out-of-window messages use approved templates and consent | Built and verified in the database path; template not yet approved by Meta. |

Additions from the plan review:

| ID | Criterion | Status |
|---|---|---|
| AC-16 | Per-user ordering; a correction applies to the intended record | Verified: strict arrival order (sequence number, delayed turn-taking) with a rapid send/undo stress test; corrections and undo target the replied-to message, else the latest recent save. |
| AC-17 | "Undo" and corrections by replying on WhatsApp | Verified: `undo`, `that was 3500`, multi-action undo, reverting a correction, 10-minute window. |
| AC-18 | Voice notes | **Open.** (Language scope was reduced to English.) |
| AC-19 | Reminder fallback when the window is closed and no template | Verified. |
| AC-20 | Per-user AI spend cap with graceful fallback | Call-count cap verified. Cost-based cap built (`DAILY_AI_COST_LIMIT_MICROS`, token prices from env; once spent, free-form text falls back to commands and receipts to manual entry) but untested against a database; it counts nothing until prices are set. |
| AC-21 | Restore test; Redis loss loses no reminder | Reminders are read from Postgres, not Redis, by design; message re-queueing after losing a queue job is verified. Deliberately stopping Redis during a reminder run is **not tested**. **Restore drills: open** (infrastructure). |
| AC-22 | Phone numbers never stored or logged in plaintext | **Partly.** Numbers are stored encrypted with a keyed hash for lookup, but `wa_id` (the same digits) is also stored in plain text for routing and sending. See decisions. |

## Specified modules not built

- **Document vault**: upload/list/search/edit/download/delete API built and smoke-tested (`scripts/smoke/documents.py`); dashboard page built (upload, edit, download, delete) and checked in a browser; documents are included in search. 
- **Document analysis**: a Postgres-queued worker (`document-analysis.service.ts`, 20 s tick, SKIP LOCKED + lease, 3 attempts, counted against the daily AI cap) sends each upload to OpenAI vision/PDF input and fills OCR text, type, title and expiry date. User edits always win; expiry below 0.7 confidence is ignored. Expiry reminders (30 and 7 days before, 09:00 local; one near-immediate if already inside the window) are ordinary reminders keyed `doc-expiry:<id>:<date>:<lead>` and re-planned on edit or delete. Verified with a fake OpenAI server (`scripts/smoke/document_analysis.py`, 15 checks); **not** verified against the real OpenAI API.
- **Search UI**: `/search` page built (notes, tasks, expenses, income, documents), checked in a browser only for the empty-result path; results rendering was not viewed.
- **Voice notes** and **documents** via WhatsApp (users are told they are not supported yet).
- **Recurring rules**: worker and API built and smoke-tested (`scripts/smoke/recurring.py`); dashboard section on the Income page renders but the create/pause/delete buttons were not clicked through in a browser. Still deferred: **transfers/accounts** (deferred by the specification).
- **PDF reports**: a printable monthly statement page (`/reports`, totals per currency, categories, transactions) produces a PDF through the browser's "Save as PDF"; there is no server-rendered PDF. Verified on screen (numbers match the data) but not the actual print output. CSV export (`GET /reports/export.csv`, formula-injection safe) is linked from Expenses and the statement.
- **OpenAI provider** (`AI_PROVIDER=openai`, `OPENAI_API_KEY`, `OPENAI_MODEL`) is implemented behind `AiExtractionService` / `AiRouterService` and unit-tested with a stubbed client. **Never called against the real API**: the prompts, the model's accuracy, confidence thresholds and cost accounting (`cost_micros` is 0) are unvalidated. A labeled receipt set and injection tests against the live model are open.
- **Evaluation harness and labeled receipt set**, which gate any automatic saving in production.
- **Monitoring**, backups and restore drills, load tests.
- Dark mode in the dashboard, and the Drizzle table definitions (queries are plain SQL; run `drizzle-kit pull` when typed queries are wanted).

## Decisions needed before launch

1. **OpenAI account terms**: data retention, no training on your data, region, and the API key. Needed before any real receipt is sent.
2. **`wa_id` in plain text.** Either accept it (it is needed to send replies and is protected by access controls) or encrypt it and look up by hash. Decide before real users.
3. **Meta**: business verification, token type, template approval, and confirmation that this product fits Meta's current rules for AI assistants.
4. **Auto-save thresholds**: set only after measuring per-field precision on real receipts (target in the spec: 98% total precision, 95% date and merchant).
5. **Backup retention** for deleted users, and each provider's retention.

- **WhatsApp documents and voice notes**: a PDF or image document message is saved to the vault (sniffed by content, deduped by hash, then analysed like a dashboard upload); a photo captioned "save ..." goes to the vault instead of the receipt reader. Voice notes are transcribed with OpenAI (`OPENAI_TRANSCRIBE_MODEL`, flat per-call cost estimate `OPENAI_TRANSCRIBE_MICROS_PER_CALL`, counted against the daily AI cap), the transcript is saved on the message before acting (retries never re-bill), then it runs through the normal router and the reply echoes what was heard so it can be undone. Verified with fake Graph and OpenAI servers (`scripts/smoke/whatsapp_media.py`, 12 checks); **not** verified with real WhatsApp media or the real transcription API.

- **Operations** (all on a single local instance with Docker Postgres/Redis; nothing here was run on production-like infrastructure):
  - Metrics: `GET /api/v1/metrics` (Prometheus text, off unless `METRICS_TOKEN` is set), `ops/alerts.yml` rules (YAML syntax checked only, not loaded into a running Prometheus), `/health/ready` now checks Redis too.
  - Backup and restore: `scripts/ops/backup.sh` and `restore-drill.sh` ran green for plain and encrypted backups; a wrong passphrase and a tampered dump were rejected.
  - Load test (`scripts/ops/loadtest.mjs`, mock AI, no WhatsApp sends, load generator on the same machine): 150 users with 800 transactions each, 60 concurrent readers for 30 s gave about 1,670 req/s with p95 55 ms; a burst of 3,000 signed webhooks was accepted in 1.3 s (p95 75 ms) and fully processed in 8.3 s with no loss, no duplicates and no 5xx, and 600 replays created nothing. Real WhatsApp sends, real AI calls and a separate database host would change these numbers.
- **Phone numbers at rest**: `wa_id` is gone from the database. Lookups use an HMAC blind index, replies use an AES-GCM copy; outbound rows keep only the hash. Migrations 0014 (additive), a backfill script, and 0015 (guarded drop). Smoke fixtures now link numbers through `wa:link`.
- **Documents**: AI-read expiry dates are marked in the UI and a "Read again" action re-queues analysis (also covers documents uploaded before analysis existed).
- **UI checks in a browser (this session)**: Documents page markers (AI-read date, reading, couldn't read) and "Read again"; creating, pausing and resuming a recurring rule on Income; the statement page's print rules are present and apply to the header, filters and print button. The actual print preview / saved PDF was not looked at.

- **Spending questions over WhatsApp**: `report [period]`, `biggest/largest expense|income [period]`, `top expenses|merchants|items|categories [period]`, `average expenses [period]`, plus free-text questions ("which item did I spend most on", "how much on fuel this month"). Periods: today, yesterday, this/last week, last 7/30 days, this/last month, this/last year, all time (user time zone, weeks start Monday). Answers come from fixed parameterised SQL per currency over posted records only; the model only picks an operation and validated parameters. Item rankings use receipt line items only. Verified with `scripts/smoke/analytics.py` (18 checks, seeded data) and live against the real OpenAI model on six free-form questions after two fixes found by that test: the model omitting null fields, and putting query fields outside `payload`. The model's choices on other phrasings are untested.

- **Amount reading (the "45,256 became 45.256" bug)**: receipts now come back from the model as printed text and the server converts them with `parseAmountText` (thousands vs decimal marks, lakh grouping, US and European styles, symbols such as "Rs."). A reading that could go two ways goes to review; an unreadable one counts as missing. Typed amounts use the same parser, and amounts the model proposes for free text or voice are checked against the digits the user wrote (a mismatch asks instead of saving). Verified live with the real model on five generated receipts (PKR 45,256 with and without decimals, lakh 2,50,000, European 1.234,56, USD 30.25): all saved correctly. Found and fixed along the way: the model returning null/string item quantities, and returning "Rs." as the currency. Not tested: handwritten or photographed (non-rendered) receipts, and other receipt layouts.
- **Currency conversion**: `convert 50 usd to pkr`, "whats 45,256 rupees in dollars" and `convert_to` on summary/stats/report ("my total spending in dollars"). Rates come from ExchangeRate-API's free open endpoint (about 160 currencies including PKR, updated daily, cached 6 h, stale up to a week), never from the model: the model only picks the amount and currencies. Answers say the rate and its date and that it is indicative. The provider's terms require attribution (shown in each answer) and fair use; check them before launch. Verified with a fake rates server (9 checks) and live with real rates and the real model.
- `apps/api/src/scripts/debug-receipt.ts` prints the model's raw receipt JSON for an image; `scripts/smoke/receipts_live.py` runs images through the whole pipeline (costs a few cents).

- **Tool-calling agent** (replaces the single-shot model router for free-form text and voice): the model calls read tools (notes, tasks, reminders, transactions, documents, search, analytics, conversion) and proposes writes that the server validates and executes; short conversation memory via `inbound_messages.reply_text` (migration 0016). Verified with a scripted fake model against the real database and tools (`scripts/smoke/agent.py`, 17 checks: per-user isolation, today/week filters in the user's time zone, write-after-read refusal, misread-amount refusal, multi-turn follow-up) and 11 unit tests; live against the real OpenAI model on about 20 questions (found and fixed: coffee mapped to a category instead of a merchant, a compound message swallowed by the expense command pattern). Not verified: photos/PDFs as agent tools (receipts and documents still use their fixed paths), accuracy over a labeled conversation set, cost per message in production.
- **Attachment follow-ups and prompt-injection boundary**: after a receipt photo or document, the agent can answer about it (`get_recent_attachment`) and act on the user's follow-up ("put this under Travel", "remind me Monday to claim it"; `set_receipt_category`, undo restores the category). The write-after-read refusal is replaced by a code check that every write comes from the user's own words (`grounding.ts`), which also covers text echoed in the bot's earlier replies. Verified: 21 new unit tests (`grounding.spec.ts`, injection cases in `agent.service.spec.ts`), `scripts/smoke/attachments.py` (16 checks: a scripted model that obeys injected receipt text saves nothing, follow-ups work, undo, per-user isolation), agent/undo/analytics smoke on a fresh database; live with the real model on a receipt carrying hidden instructions (extraction ignored them; the agent refused "do what the note on the receipt says"; follow-ups worked). Found and fixed live: photos were invisible in the agent's history, so it never looked at them. Not verified: PDFs/documents live (the test webhook sends only images), receipt captions with requests (still only used for extraction), accuracy over a labeled set.
