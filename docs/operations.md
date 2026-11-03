# Operations runbook

## Components and what they hold

| Component | Holds | If it is lost |
|---|---|---|
| PostgreSQL | All records, reminders, message and action state, audit log | Restore from backup (see below). This is the system of record. |
| Redis | The job queue only | Nothing is lost. Jobs are re-created from Postgres by the sweeper within a minute; reminders do not depend on Redis. |
| Object storage (`STORAGE_DIR`) | Receipt images, downloaded media, exports | Receipts lose their image but keep their extracted data. Back it up with the database. |

## Message lifecycle and where it can stall

1. Webhook verified (signature over the raw body) and the message stored with a unique provider id. A replay is a no-op.
2. A job is queued with the message id as its job id (idempotent).
3. The worker handles it. Per user, messages are processed one at a time (advisory lock) so a correction never overtakes the message it refers to.
4. The result is stored, then one reply is sent. The reply row is written before the send, so a crash cannot lose the record of it.

Statuses on `inbound_messages`: `received` → `processing` → `done` | `needs_review` | `failed`.

| Symptom | Likely cause | Action |
|---|---|---|
| Messages stuck in `received` | Redis was down when they arrived | None needed: the sweeper re-queues messages older than one minute. |
| Messages stuck in `processing` | Worker crashed mid-job | BullMQ re-runs stalled jobs; handlers are idempotent. If it persists, check worker logs. |
| `failed` with `ai_limit` | User hit the daily scan cap (`DAILY_AI_CALL_LIMIT`) | User can retry from the dashboard next day, or raise the cap. |
| `failed` with `ai_not_configured` | No AI provider set | Configure the provider, then users can press Retry. |
| Replies show `not_sent` | WhatsApp credentials missing | Set `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`. |
| Replies show `failed` | Meta rejected the send (`error_code` has Meta's code) | Check the code in Meta's error reference; common: expired token, outside the 24h window. |

Users see failed messages on the Overview page and can press **Retry**. Retrying clears only the failed parts, so completed records are never repeated.

## Reminders

The scheduler runs every 30 seconds inside the API. It claims due rows with `FOR UPDATE SKIP LOCKED`, so running several API instances is safe.

Delivery rules, in order:
1. Inside the 24-hour window (23h with a safety margin): a normal WhatsApp message.
2. Outside it: only the approved template `munshi_reminder`, and only if the user opted in (Settings → WhatsApp). Until Meta approves it, the row in `message_templates` stays `pending` and is never used.
3. Otherwise, or if WhatsApp fails: the reminder appears in the dashboard (Overview → Needs your attention). A reminder is never silently dropped.

After the template is approved:

```sql
UPDATE message_templates SET status = 'approved' WHERE name = 'munshi_reminder';
```

Delivery is at-least-once: a crash between sending and committing can produce one duplicate message, never a missing one. After downtime a recurring reminder sends one catch-up message, then resumes its schedule.

## Backups and recovery

`scripts/ops/backup.sh [dir]` writes a custom-format `pg_dump`, a tarball of `STORAGE_DIR` and a `SHA256SUMS` manifest. Set `BACKUP_PASSPHRASE` to encrypt both files (AES-256). On a managed database use its snapshots plus point-in-time recovery instead of the `pg_dump` step; the file-store step still applies.

`scripts/ops/restore-drill.sh <dir>` proves a backup is usable. It verifies checksums, restores into a throwaway database, compares row counts for the main tables, the migration count, forced row-level security, the sum of all transaction amounts and the number of stored files against the live system, then drops the scratch database. It never touches the live database. Verified locally for plain and encrypted backups; a wrong passphrase and a tampered dump are both rejected.

Run the drill on a schedule (weekly is a sensible start) and after any migration that changes data. An untested backup is not a backup.

After a restore, queued jobs are gone but nothing is lost: pending messages are re-queued by the sweeper and reminders are re-read from Postgres. Keep `PHONE_ENCRYPTION_KEY` and `PHONE_HASH_PEPPER` somewhere separate from the backups: without them stored phone numbers cannot be read or looked up.

## Data retention and deletion

- **Account deletion** revokes sessions, unlinks WhatsApp and cancels reminders at once. Data is kept for `ACCOUNT_RETENTION_DAYS` (default 30), then purged: rows (foreign keys cascade) and all stored files. A log entry records the purge without identifying the user.
- **Exports** expire after 7 days and are purged with their files.
- **Not yet covered, and must be decided before launch:** how long backups keep a deleted user's data; how long the AI provider retains images and text (choose a provider's zero-retention / no-training terms and record them here); WhatsApp message history held by Meta.

## Rotating secrets

| Secret | Notes |
|---|---|
| `WHATSAPP_ACCESS_TOKEN` | Replace and restart; no data impact. |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Change in Meta first, then here, or webhooks are rejected for the gap. |
| `PHONE_ENCRYPTION_KEY` | Changing it makes stored phone numbers unreadable. Re-encrypt in a migration before swapping. |
| `PHONE_HASH_PEPPER` | Changing it breaks phone lookup. Recompute hashes in a migration first. |

## Monitoring

- `GET /api/v1/health` is liveness; `GET /api/v1/health/ready` checks Postgres and Redis and reports `degraded` if either is down.
- `GET /api/v1/metrics` is Prometheus text, off unless `METRICS_TOKEN` (16+ characters) is set, then `Authorization: Bearer <token>`. Gauges come from Postgres, so every instance reports the same thing: inbound/outbound messages by status (24 h), stuck inbound messages, overdue reminders, overdue recurring rules, documents by analysis status and stuck ones, today's model calls and spend, queue depth, and in-process HTTP request counts and durations.
- `ops/alerts.yml` holds the alert rules (API down, stuck messages, overdue reminders, WhatsApp send failure rate, 5xx rate, queue backlog, document analysis stuck, daily spend). `ops/prometheus.example.yml` shows the scrape config. The rules file has been checked for YAML syntax only; it has not been loaded into a running Prometheus.
- Still to do before launch: error tracking, and shipping structured logs off the host.

## Phone numbers at rest

WhatsApp numbers are never stored in plaintext. `whatsapp_accounts` and `inbound_messages` hold an HMAC blind index (`phone_hash` / `wa_hash`, used for lookups and the wrong-code lockout) and an AES-256-GCM copy (`phone_e164_enc` / `wa_enc`, decrypted only to send a reply or reminder). Outbound rows keep only the hash. The data export decrypts the user's own number. A database dump alone therefore reveals no numbers; the key and pepper are needed.

Upgrading a database that still has plaintext values: run migrations through 0014, then `pnpm --filter @munshi/api wa:backfill`, then migration 0015 (it refuses to run while any plaintext remains and then drops the columns).

## Load testing

```bash
pnpm --filter @munshi/api load:seed 25 /tmp/munshi-load.json      # dev only: users, sessions, linked numbers
THROTTLE_LIMIT=100000 node apps/api/dist/main.js                  # raise the per-IP limit so one machine can generate load
node scripts/ops/loadtest.mjs /tmp/munshi-load.json
```

It runs dashboard reads, then a signed-webhook burst, then replays, and checks that every message was stored once, reached a final status, produced exactly one expense, and that replays created nothing. Results from this repository's runs are in `docs/status.md`.

