# Munshi: architecture and developer handoff

Read this first, then [status.md](status.md) (what is verified vs. not), [operations.md](operations.md) (running it) and [meta-setup.md](meta-setup.md) (WhatsApp). The product spec is not in the repo; [plan-updates.md](plan-updates.md) records the amendments made to it.

## 1. What it is

A WhatsApp-first personal organizer. A user links their number to a web account, then sends messages to one WhatsApp number: expenses/income ("spent 450 on lunch"), receipt photos, notes, tasks, reminders, PDFs/photos to save, voice notes, and questions ("biggest expense this month", "convert 50 usd to pkr"). Everything lands in a private dashboard.

## 2. Stack and layout

| Piece | Tech |
|---|---|
| `apps/api` | NestJS 11, REST under `/api/v1`, port 4000 |
| `apps/web` | Next.js 15 dashboard, port 3000 (Google sign-in, cookie session) |
| `packages/contracts` | Zod schemas shared by API and web: money parsing, receipt/action/analytics schemas. **Run `pnpm build` in it after editing**; the API consumes the built output |
| `packages/db` | Plain SQL migrations `0001`–`0015` + runner (`pnpm db:migrate`). No ORM; queries are plain SQL |
| Infra | Postgres 17 (host port 5433) and Redis 7 (6380) via `docker compose` (`pnpm infra:up`) |
| AI | OpenAI via the official `openai` SDK, wrapped in `modules/ai/openai.client.ts`. `AI_PROVIDER=openai|mock`; mock/rules are not allowed in production |
| Other | BullMQ on Redis, local file storage (`STORAGE_DIR`), Turborepo + pnpm |

Run locally: `pnpm infra:up && pnpm db:migrate && pnpm dev`, config in `.env` (see `.env.example`; `.env` is gitignored).

## 3. Design rules the code enforces

1. **Money is integer minor units + explicit currency.** Currencies are never added together; reports group per currency. FX is for display only (`convert`).
2. **The model only proposes.** It has no tools. Its JSON is validated against allowlisted Zod schemas and executed by the owning service. Text extracted from images/documents can only fill fields, never add actions.
3. **Amounts are never parsed by the model.** Receipts come back as printed text (`"45,256"`) and `parseAmountText` (contracts) converts them. Ambiguous readings go to review. `guardAmounts` rejects model-proposed amounts that don't match digits the user typed.
4. **Everything is idempotent.** Replayed webhooks, retried jobs and multi-action messages cannot duplicate records (unique provider message id, `message_actions (inbound_message_id, seq)`, `transactions (user_id, dedupe_key)`).
5. **Tenant isolation twice.** Every query is scoped by `user_id`, and Postgres row-level security enforces it: `withUserScope` (`common/database/tx.ts`) runs `SET LOCAL ROLE munshi_app` + `app.user_id`. Workers use the same role.
6. **Postgres is the source of truth for time-based work.** Reminders, recurring rules, document analysis and the inbound sweep are DB-driven; losing Redis loses no reminder.
7. **Phone numbers are never stored in plaintext.** HMAC blind index (`*_hash`) for lookup + AES-GCM (`*_enc`) for sending (`common/security/wa-identity.ts`; keys `PHONE_HASH_PEPPER`, `PHONE_ENCRYPTION_KEY`).

## 4. Life of a WhatsApp message

```
Meta ──POST /api/v1/webhooks/whatsapp──▶ WebhookController
        verify X-Hub-Signature-256 (raw body, WHATSAPP_APP_SECRET)
        parse (whatsapp.schemas.ts) ──▶ IngestionService
            INSERT inbound_messages ... ON CONFLICT (provider_message_id) DO NOTHING   ← durable first
            enqueue BullMQ job (idempotent job id) ──▶ return 200 fast
            (delivery/read status events update outbound_messages instead)

BullMQ worker: InboundProcessor.process(id)
   skip if already done/needs_review/failed        ← at-least-once safe
   wait for earlier messages of the same user      ← per-user ordering (seq + mustWait; stale after 5 min)
   status = processing
   unlinked number? ─▶ LinkingService: expects a link code from the dashboard, replies, lockout on abuse
   linked ─▶ withUserLock (advisory lock per user) ─▶ handleLinked by message_type:
        text   ─▶ OrchestratorService.handle()
        audio  ─▶ VoiceService (reader first, OpenAI fallback; transcript saved first) ─▶ OrchestratorService
        image  ─▶ caption starts with "save"? DocumentsService.store : ReceiptPipeline.process
        document (PDF/Office/text/image) ─▶ DocumentsService.store (sniffed by content, deduped by hash)
   finish(): inbound_messages.status = done | needs_review | failed (+error)
   reply():  WhatsappClient.sendText (decrypts wa_enc, records outbound_messages)
```

Safety nets: a sweeper (every 60 s) re-queues `received` rows older than a minute whose job was lost; failed jobs are visible and retryable (`messages.controller.ts`); media is fetched in the worker (`MediaService`, size/type limits) and stored via `StorageService`.

### 4a. Text path: `OrchestratorService.handle` (`modules/orchestration`)

In order:
1. **Replay**: if this inbound message already produced actions, return the stored reply.
2. `help` → canned text.
3. `undo` / `that was 3500` corrections: target is the replied-to message, else the latest recent save (10-minute window); never goes through a model.
4. **Pending date clarification** (`pending_actions`): a reply like "tomorrow 5pm" completes the earlier reminder/task; "cancel" closes it.
5. **Fast path**: `routeByRules` (`ai/rule-router.ts`) handles exact commands (`note: …`, `report`, `biggest expense`, `convert 50 usd to pkr`) deterministically and for free. Messages that look like two requests ("spent 500 on lunch **and remind me** …") skip it.
6. **Agent** (`agent.service.ts`, when `AI_PROVIDER=openai` and the user is under the daily AI cap): a function-calling loop, max 5 model steps. The model sees the system prompt (date, time zone, currency, the user's categories, rules), the last 6 exchanges from the past 30 minutes (`inbound_messages.reply_text`; a photo or file shows only as "(sent a photo)" plus its caption), and the user's message. Without a configured model, or over the cap, the old router path runs (rules only).
7. The agent's **read tools** run immediately (`agent-tools.ts`, fixed parameterised SQL scoped to the user): `list_notes`, `list_tasks`, `list_reminders`, `list_transactions`, `list_documents`, `search_everything`, `spending_analytics` (→ `AnalyticsService`), `convert_currency` (→ `FxService`), `get_recent_attachment` (the latest receipt or document from the last 30 minutes: what was read and saved). Its **write tools** (`create_expense|income|note|task|reminder`, `set_receipt_category`, `save_photo_as_document`, `send_document`, which sends one of the user's saved files back to them as a WhatsApp photo/document after the reply) only *propose*: they become `IntentAction`s that go through `run()` as before (date resolution/clarification, `message_actions` idempotency, owning service validation). A photo or file sent without a caption is not read at all: `AttachmentChoiceService` stores the bytes, opens a `pending_actions` row (`attachment_choice`, 24 hours) and asks with four numbered options (document, expense, both, don't save); the reply is matched in code before routing. Text sent with no word on what it is (a bare list, or anything the model hands over with `ask_what_to_save`) gets a similar question (`text-choice.ts`, `pending_actions` row `save_text`, 15 minutes: note, document, expense, tasks, don't save); an expense is then asked for its price, and the questions are left out of the model's history because it copies them. Links are kept as notes tagged `link` (`link-save.ts`), and a link in a note must be exactly one the user sent. `set_receipt_category` never names a record: the server picks the latest receipt's expense, and `undo` restores the old category. The model never saves anything and its claims of success are not relayed.
7a. **Changes to saved records** (`changes.service.ts`): the write tools `delete_item`, `update_item`, `restore_item` and `confirm_expense` describe a record by kind, name words, amount or period, never by id. The server searches only the user's own records. One match acts at once and can be undone; several matches get a numbered list (`pending_actions` `pick_item`, 15 minutes); "all ..." lists them and waits for "yes" (`confirm_items`, max 50). Updates go through the owning service at the record's current version and store the old values for undo. A pending receipt is confirmed by "confirm"/"yes" without a model. Deleted expenses, income, notes, tasks and documents stay in the trash for 30 days (`TrashService`, `GET /trash`, `POST /trash/:kind/:id/restore`, purge every 6 hours; anything deleted before 8 Dec 2026 counts from that day). A name that only nearly fits (a misspelling, or a date or amount that doesn't match) is offered as "did you mean", never changed on a guess. Plain "delete <name>" and "delete all <kind> [date]" are read in code (`parseDelete`, `parseBulkDelete`) without the model. Several deletes the model proposes from one vague message become one "yes" question.
8. **Grounding check** (`grounding.ts`, the prompt-injection boundary): text from tool results, receipts, documents and the bot's own earlier replies can be written by someone else, so every proposed write must come from the user's own words (current message plus their earlier turns, never bot replies or tool output). Expense/income amounts and non-default currencies must appear in those words (no number at all → refused; a different number → the user is asked); at least half of the meaningful words in a note/task/reminder (title, content, time) must; a recurrence needs a word like "every"/"weekly"; a receipt category must be named. For changes to saved records, the name, period, new values and "all" must be in the user's words, and a delete needs a delete word in the current message (or the one before it, when this one only completes it: "from documents"). Target words the model added that the user never wrote are dropped first (`narrowToUser`). A refused write is reported as "left out", and a model reply claiming success is dropped. Other guards: amounts are passed as the user's text and parsed by `parseAmountWithSuffix`; max 6 writes and 25 rows per read; tool results are clipped.

9. **Answer check** (`answer-check.ts`): amounts in the agent's answer must appear in tool results, the user's words or earlier replies, and a weekday next to a date must match it. A wrong answer is sent back to the model once, then replaced with "couldn't confirm". The agent loop also sends back, once, an answer that claims a change no tool made or states what is recorded without a lookup in that message. Records still awaiting review are added to the reply by code if the model leaves them out.

Shop and payer names are matched by `common/closest-name.ts`: case, punctuation, spacing and "&"/"and" never matter, and small misspellings are matched with a note saying which saved name was used.

Attachments themselves still take fixed paths (4b, documents in section 5): the model reading an image fills a fixed schema and has no tools. Only the extracted fields reach the agent, as data.

To add a capability for the assistant: add a spec to `READ_TOOLS`/`WRITE_TOOLS` and a case in `AgentToolsService` (`executeRead` or `toAction`); for a new write also an action type in `contracts/actions.ts` and a case in `OrchestratorService.perform`.

### 4b. Receipt path: `ReceiptPipeline.process` (`modules/finance`)

image → `AiExtractionService` (reader text when every line was clear and the total checks out, else OpenAI vision; printed-text amounts) → `extraction_runs` row (model, prompt version, output) → `evaluateReceipt` in `receipt-policy.ts` (confidence thresholds, reconciliation of items vs. subtotal vs. total, date range, duplicate image/similar transaction) → outcome:
- `auto`: one `transactions` row (+ `transaction_items`, `receipts`, audit log), confirmation reply.
- `review`: saved as `pending_review`, user told to confirm in the dashboard.
- `failed`: stored on the receipt with a reason.

Thresholds are **placeholders** until calibrated on labeled receipts.

### 4c. Outbound and reminders

- `messaging/whatsapp.client.ts` sends text/templates through the Graph API and records `outbound_messages` (status updates arrive via the webhook).
- `organizer/reminder.scheduler.ts` ticks, claims due rows with `FOR UPDATE SKIP LOCKED`, and chooses a channel: inside the 24 h window free-form text; outside it an approved template (only for users with `reminder_templates` consent); otherwise it surfaces in the dashboard inbox. Delivery is unique per `(reminder_id, fire_at, channel)`. **No message template is approved at Meta yet.**

## 5. Other background workers (all Postgres-driven)

- Reader (`apps/reader`, Python, no secrets, no internet, only the API can reach it): RapidOCR for photos and scans, pypdfium2 for PDFs, MarkItDown for Word/Excel/PowerPoint, faster-whisper large-v3-turbo for voice. Files are parsed in a child process with limits. `READER_URL` turns it on (`reader.client.ts`); when it is down or unsure, OpenAI is used, except for Office and text files, which wait and retry.
- Document analysis (`documents/document-analysis.service.ts`): 20 s tick, `SKIP LOCKED` + lease, 3 attempts; text from the reader (OpenAI vision/PDF when the read is poor), then type/title/expiry from the model; user edits win; expiry < 0.7 confidence ignored.
- Document expiry (`document-expiry.service.ts`): plans reminders 30 and 7 days before, 09:00 local, keyed `doc-expiry:<id>:<date>:<lead>`.
- Recurring rules (`finance/recurring.service.ts`), inbound sweeper (above), account purge after `ACCOUNT_RETENTION_DAYS` (`account/`).

## 6. Data model highlights

Core tables: `users`, `sessions`, `whatsapp_accounts`, `inbound_messages` (status, seq, encrypted sender), `outbound_messages`, `message_actions`, `conversation_state`, `transactions` (expense/income/refund; `status` posted|pending_review|void, `dedupe_key`), `transaction_items`, `receipts`, `extraction_runs`, `categories`, `budgets`, savings goals, `notes`, `tasks`, `reminders`, `reminder_deliveries`, `message_templates`, `user_consents`, `documents`, `ai_usage`, `audit_logs`. Check `packages/db/migrations` for the truth; migrations are forward-only (0015 dropped plaintext `wa_id` after the `wa:backfill` script).

## 7. HTTP API and dashboard

- Auth: `GET /auth/google` → Google → `/auth/google/callback` → httpOnly session cookie (`munshi_session`). Google sign-in is the only login. `session.guard.ts` protects everything except the webhook/health.
- Controllers: account/export/delete, transactions (`/expenses`, `/income`), reports (+CSV), organizer (notes/tasks/reminders), documents, search, WhatsApp link + message retry, health (`/health`, `/health/ready`), `/metrics` (Bearer `METRICS_TOKEN`, off if unset).
- Dashboard pages (`apps/web/app/(app)`): overview, expenses, income, budgets, reports (print-to-PDF statement), notes, tasks, documents, search, settings (WhatsApp linking).
- Dev only: `POST /webhooks/whatsapp/test` injects a message without a signature (404 in production).

## 8. Configuration (`.env`)

Core: `DATABASE_URL`, `REDIS_URL`, `PORT`, `WEB_ORIGIN`, `NEXT_PUBLIC_API_URL`, `SESSION_*`. Google: `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI`. WhatsApp: `WHATSAPP_VERIFY_TOKEN/APP_SECRET/ACCESS_TOKEN/PHONE_NUMBER_ID`, `GRAPH_API_VERSION`. Crypto: `PHONE_ENCRYPTION_KEY`, `PHONE_HASH_PEPPER`. AI: `AI_PROVIDER`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_TRANSCRIBE_*`, price and daily cap vars (`DAILY_AI_COST_LIMIT_MICROS`, `DAILY_AI_CALL_LIMIT`). Misc: `STORAGE_DIR`, `MAX_MEDIA_BYTES`, `TRUST_PROXY`, `THROTTLE_LIMIT`, `FX_*`. **API processes read env at start; restart after changes.**

## 9. Testing

- Unit: `pnpm --filter @munshi/api test` and contracts tests (137 at last run).
- End-to-end smoke scripts in `scripts/smoke` (see its README) against a running stack with a simulated WhatsApp and fake Graph/OpenAI servers. Link a test number with `wa:link`.
- `receipts_live.py` and `analytics.py` (`FREEFORM=1`) hit the real OpenAI API and cost a few cents.
- Ops: `scripts/ops/backup.sh`, `restore-drill.sh`, `loadtest.mjs`; alert rules in `ops/alerts.yml`.

## 10. What is and isn't proven

Proven against the real services: WhatsApp text in/out through the Meta test number, OpenAI routing/receipts/transcription paths used in live tests, FX rates. **Not yet proven:** real phone photo/PDF/voice flows after the latest changes, handwritten or photographed receipts, alerts loaded in a real Prometheus, Google login end to end (credentials just added), production deployment.

## 11. Open work for the next developer

1. Deploy: production runs on a single-node k3s cluster (Oracle VM) via `deploy/k8s/` (manifests, Traefik + Let's Encrypt, images streamed over SSH, nightly backup CronJob; see `deploy/k8s/README.md`). `deploy/` also keeps a docker compose alternative for a plain server. Still open: off-server backup copies, log shipping/error tracking, a real domain, and later managed Postgres/Redis and object storage.
2. Meta: business verification, permanent system-user token (tokens in dev are temporary), reminder template approval, webhook on a stable domain (dev uses a throwaway Cloudflare tunnel).
3. Calibrate receipt thresholds on a labeled set; add prompt-injection tests; confirm OpenAI data terms and model prices.
4. Server-rendered PDF reports; transfers/accounts (deferred); dark mode; independent security review.
5. Rotate every secret that was pasted into chat during development (OpenAI key, Meta token and app secret, Google client secret).
6. Confirm ExchangeRate-API terms (attribution is already printed in answers).
