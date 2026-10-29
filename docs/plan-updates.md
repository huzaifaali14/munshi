# Plan Updates: WhatsApp-First Personal Organizer

Amendments to the Implementation Specification. Section numbers refer to the original. Anything not mentioned stays as written.

## 1. Defects that must be fixed

| # | Issue | Fix |
|---|-------|-----|
| D1 | `whatsapp_accounts` stores only `phone_number_hash`. A hash cannot be used as a send recipient, so replies and reminders are impossible. | Store `phone_e164_encrypted` (app-level encryption, key in secrets manager) plus `phone_hash` (HMAC with a pepper) for lookup. Also store Meta's `wa_id`. Keep the identity field abstract so a change in what Meta returns (e.g. username-style IDs) is a one-column change. |
| D2 | Reminders are the core feature, but the 24-hour window makes free-form sends unreliable. The spec leaves template approval to Sprint 6. | Template submission and approval start in Sprint 0 (lead time is outside our control). Reminder sender checks the window at send time: inside the window send free-form, outside it send the approved template, and if neither is possible (no consent or no template) surface the reminder in the dashboard and send email or web push. |
| D3 | Reminder durability depends on BullMQ and Redis. A Redis flush loses delayed jobs. | Postgres is the source of truth (`reminders.next_fire_at`). A sweeper runs every minute, selects due rows with `FOR UPDATE SKIP LOCKED`, and enqueues. BullMQ is only the executor. The idempotency key is `(reminder_id, fire_at)`. |
| D4 | No per-user ordering. Two quick messages (receipt photo, then "that was 3,500") can be processed out of order, and clarification replies depend on order. | Process inbound messages serially per user: queue group key per `user_id`, or a Postgres advisory lock per user inside the job. |
| D5 | Corrections ("change that to 3,500", "undo") have no way to find the target record. | Bind to the WhatsApp reply `context.message_id` first. Fall back to "most recent record from this user within N minutes". If still ambiguous, ask one clarification. Store `outbound_messages.entity_type/entity_id` so every confirmation maps to a record. |
| D6 | Refunds and income are separate tables, so linking a refund to its original expense, budgets, and reports all need cross-table logic. | See decision Q3. Recommended: one `transactions` ledger table (see section 2). |
| D7 | No language requirement. Pakistan-oriented users will send Urdu, Roman Urdu, and mixed English. | Add requirement: English, Urdu, and Roman Urdu for text and voice. Number parsing for `5k`, `2 lakh`, `1.5 crore`, Urdu numerals. Receipts with Urdu text. Add these to the eval set. |
| D8 | Receipt example is internally inconsistent: items total 425000 but subtotal is 420000. | Make item totals sum to subtotal, and subtotal + tax - discount = total. Use it as the reconciliation unit test. |
| D9 | Prompt-injection rule is stated for documents but is not an enforceable boundary. | Hard rule: the only instruction channel is the user's own typed or transcribed message. Text extracted from images, documents, or forwarded content can only fill extraction fields. It can never add or change actions. Extraction calls get no tools. |
| D10 | Destructive actions over WhatsApp are underspecified. | Delete or bulk change via WhatsApp always requires a confirmation reply. Deletes are soft with a 30-day recovery window. "Undo" is valid for 10 minutes after a save. |

## 2. Schema changes (section 4)

New or changed tables. Every table also gets `created_at`, `updated_at`, `version` (optimistic concurrency), and `deleted_at` where user-facing.

- **transactions** (recommended replacement for `expenses` + `income`): `id, user_id, type (expense|income|refund|transfer), amount_minor (positive), currency, occurred_on, counterparty, category_id, account_id (nullable, for later), refund_of_id (FK to transactions, required when type=refund and the original is known), status (posted|pending_review|void), source (whatsapp|manual|import), dedupe_key`. `expense_items` and `receipts` link to it. If Q3 is answered "keep separate", add `refund_of_expense_id` to `income` and a `kind` column instead.
- **whatsapp_accounts**: add `phone_e164_encrypted`, `wa_id`, `last_inbound_at` (window tracking), `consented_at`, `consent_scope`.
- **user_consents**: `user_id, channel, purpose (service_replies|reminder_templates|marketing), granted_at, revoked_at, evidence`.
- **message_templates**: `name, language, category, status, variables_schema, meta_template_id`.
- **outbound_messages**: add `reminder_id, entity_type, entity_id, send_mode (service|template), error_code, attempts`.
- **reminder_deliveries**: `reminder_id, fire_at, channel, outbound_message_id, status, provider_response`. Unique `(reminder_id, fire_at, channel)`.
- **reminders**: add `next_fire_at`, `last_fired_at`, `recurrence_rule` (RRULE, evaluated in the user's IANA zone), indexed on `(status, next_fire_at)`.
- **idempotency_keys**: `user_id, key, request_hash, response_json, created_at`. Unique `(user_id, key)`. Used by financial POSTs.
- **outbox**: `id, user_id, kind, payload_json, dedupe_key, status, available_at`. Written in the same transaction as the domain change; a relay publishes it.
- **extraction_runs**: `id, entity_type, entity_id, provider, model, prompt_version, schema_version, input_ref, output_json, field_confidence, latency_ms, cost_micros`. Replaces the loose `extraction_json` fields on `receipts` for traceability.
- **conversation_state**: `user_id, pending_action_id, last_context_message_id, updated_at`.
- **exports**: `id, user_id, status, storage_key, expires_at`.
- **ai_usage**: `user_id, day, calls, cost_micros` for spend caps.
- Constraints: unique `(provider, provider_message_id)` on `inbound_messages`; unique `(user_id, dedupe_key)` on `transactions`; budget overlap prevented with a `gist` exclusion constraint on `(user_id, category_id, daterange)`.
- Row-level security: set `app.user_id` with `SET LOCAL` per transaction. Workers use a role that does not bypass RLS; background jobs set the user context explicitly.
- Currency: no FX conversion in the MVP. Reports group by currency. Revisit when a real need appears.

## 3. Processing and architecture changes

1. **Webhook**: enable NestJS `rawBody` for signature verification. Branch early on `messages` vs `statuses`. Handle out-of-order and duplicate status events by only moving status forward.
2. **Media**: the first worker step downloads the media, stores it, hashes it, and validates type and size. Everything later uses the stored copy, never the Meta URL.
3. **Voice notes**: transcribe, then reply with the transcript ("I heard: ...") on any action that writes financial data. Low-confidence transcripts ask for confirmation before saving.
4. **Confirmations**: use interactive reply buttons (Confirm / Edit / Undo) inside the service window. Every save reply includes a short record summary.
5. **Dedupe layers**: provider message ID (exact replay), image SHA-256 (same file), and semantic key of merchant + date + total within a tolerance (different photo, same receipt). Layers two and three flag, never auto-merge.
6. **Queue option**: if Redis is only used for BullMQ, consider `pg-boss` for the MVP. One datastore fewer, and the outbox becomes a single transaction. Keep BullMQ if you expect high throughput soon. Decision Q5.
7. **Cost and abuse controls**: per-user daily AI call and spend caps (`ai_usage`), per-user message rate limit, and a global kill switch for AI extraction that falls back to "manual entry needed".
8. **Dashboard sync (FR-09)**: server-sent events or short polling for new and updated records so a WhatsApp save appears without a manual refresh.
9. **Auth**: pick one primary method (recommended: email magic link or passkey, with optional Google). Next.js and NestJS on the same registrable domain so the session cookie is first-party; add CSRF protection for cookie-authenticated mutations.
10. **Observability**: add per-user correlation IDs from webhook to worker to outbound message, and a "stuck messages" view for failed or retried jobs (supports AC-12).

## 4. Revised delivery plan

Principle: get the vertical slice live early; start long-lead items on day one.

| Phase | Scope | Exit criterion |
|-------|-------|----------------|
| **Sprint 0** (parallel, day 1, not engineering-bound) | Meta developer app, WhatsApp Business Account, business verification, test number, submit reminder template(s), choose AI provider and review its data terms, start collecting and labeling 150-300 real receipts (varied merchants, quality, Urdu). | Test number sends and receives in Meta's sandbox. Templates submitted. |
| **Sprint 1** Foundation | Monorepo, Docker, migrations (core tables + RLS), auth, WhatsApp account linking, storage, CI, logging, webhook simulator. | User can sign in and link a phone via one-time code. |
| **Sprint 2** Vertical slice | Webhook verify + signature, durable ingestion, per-user ordering, media fetch, receipt extraction, validation, save once, WhatsApp confirmation, minimal dashboard list with receipt preview. | **Milestone**: a real receipt photo becomes exactly one expense visible in the dashboard. |
| **Sprint 3** Finance | Review flow, correction/undo (reply-bound), duplicate layers, income, refunds, budgets, savings goals, idempotency keys, eval harness on labeled set. | AC-02, 03, 04, 10 pass. |
| **Sprint 4** Organizer | Router with multi-action, notes, tasks, reminders (sweeper + window/template logic), documents, voice, Urdu/Roman Urdu. | AC-05, 07, 08, 15 pass. |
| **Sprint 5** Dashboard | Overview, tables, charts, reports, search, exports. | AC-06, 09, 13 pass. |
| **Sprint 6** Hardening | Security tests, threshold calibration, recovery drills, backup restore, alerting, load tests, rollout. | All critical ACs pass in staging. |

## 5. Acceptance criteria additions

- **AC-16**: Two messages sent in quick succession are processed in order per user, and a correction always applies to the intended record.
- **AC-17**: Replying to a confirmation with "undo" or a corrected value changes exactly that record and is audited.
- **AC-18**: Voice notes and Urdu/Roman Urdu text route correctly on the labeled set at the same target as English (95%).
- **AC-19**: A reminder due outside the service window is sent via template if consented; otherwise it appears in the dashboard and fallback channel. Never silently dropped.
- **AC-20**: Per-user AI spend cap triggers a graceful "manual entry" fallback and an alert.
- **AC-21**: A restore from backup is performed and verified on a schedule; Redis loss does not lose any reminder.
- **AC-22**: Phone numbers are never stored or logged in plaintext.

## 6. Decisions needed (with recommended defaults)

- **Q1**: Who are the users? Only you and a few known people, or a public launch? (Default: private beta of under 20 users. Public launch adds Meta business verification, template policy review, billing, and abuse handling.)
- **Q2**: Languages at launch? (Default: English + Urdu + Roman Urdu.)
- **Q3**: Unified `transactions` ledger or separate expense/income tables? (Default: unified.)
- **Q4**: Which AI provider(s), and are you comfortable sending receipt images to a third party under its enterprise/no-training terms? (No default; this blocks Sprint 2.)
- **Q5**: Keep Redis + BullMQ, or Postgres-only queue (pg-boss) for the MVP? (Default: pg-boss, unless you already run Redis.)
- **Q6**: Web login method? (Default: email magic link + optional Google.)

## 7. Verify with Meta before committing

These are fast-moving policy areas. Confirm against current Meta documentation before the design is locked:

- Current rules on general-purpose AI assistants on the WhatsApp Business Platform, and that a task-specific organizer clearly falls within the allowed use.
- Per-message pricing for utility templates vs service-window messages (affects the cost of reminders).
- Whether sender identifiers in webhooks may become username-based instead of phone numbers, and how that affects account linking.
- Business verification requirements and the test-recipient limit while unverified.
