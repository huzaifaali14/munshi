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

Not automated by this repository; set these up on the managed database:

- Daily encrypted automated backups plus point-in-time recovery.
- Restore into a scratch database on a schedule and run `pnpm db:migrate` plus `scripts/smoke/api.py` against it. An untested backup is not a backup.
- Back up `STORAGE_DIR` (or enable versioning on the bucket) on the same schedule.

After a restore, queued jobs are gone but nothing is lost: pending messages are re-queued by the sweeper and reminders are re-read from Postgres.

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

## Monitoring (to build)

Nothing is exported yet. Before launch add: error tracking, structured logs shipped off the host, and alerts on queue age, retry rate, receipts needing correction, extraction latency, WhatsApp delivery failures, and `/api/v1/health/ready`.
