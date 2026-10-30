# Munshi

A WhatsApp-first personal organizer. Send a receipt photo, a note, a reminder or an expense as a message; it lands in a private dashboard, organized and searchable.

- Receipts become expenses (saved automatically when confident, flagged for review when not)
- Income, budgets, savings goals and monthly reports
- Notes with full-text search, tasks, and reminders delivered on WhatsApp
- Data export and account deletion

Status and gaps: [docs/status.md](docs/status.md). Operating it: [docs/operations.md](docs/operations.md). Connecting WhatsApp: [docs/meta-setup.md](docs/meta-setup.md).

## Architecture

```
WhatsApp Cloud API ──webhook──▶ NestJS API ──▶ PostgreSQL (system of record, row-level security)
                                   │  ▲
                          BullMQ ◀─┘  └─ reminder scheduler (Postgres-backed)
                          (Redis)
                                   │
                  workers: media fetch → AI extraction → validation → records → WhatsApp reply
Next.js dashboard ──REST──▶ NestJS API
```

| Path | What it is |
|---|---|
| `apps/api` | NestJS REST API under `/api/v1`, webhook ingestion, queue worker, reminder scheduler |
| `apps/web` | Next.js dashboard |
| `packages/contracts` | Zod schemas shared by API and web (requests, responses, AI payloads) |
| `packages/db` | SQL migrations, migration runner, Postgres client |
| `scripts/smoke` | End-to-end checks against a running stack |

Design rules that the code enforces:

- Money is stored as integer minor units with an explicit currency; currencies are never added together.
- The model only **proposes** actions. Every action is validated against an allowlisted schema and executed by the owning service; model output is never executed or used as SQL.
- Every message and action is idempotent: replayed webhooks, retried jobs and multi-action messages cannot create duplicate records.
- User data is scoped by `user_id` in every query and again by PostgreSQL row-level security.
- Reminders live in Postgres, not Redis; a Redis flush cannot lose one.

## Local setup

Requires Node 22+, pnpm 9 and Docker.

```bash
cp .env.example .env     # then generate the secrets it mentions
pnpm install
pnpm infra:up            # Postgres on 5433, Redis on 6380
pnpm db:migrate
pnpm dev                 # API http://localhost:4000, web http://localhost:3000
```

Without Meta or AI credentials the system still runs: set `AI_PROVIDER=mock` for development, and use the development simulator (`POST /api/v1/webhooks/whatsapp/test`, disabled in production) to send messages through the real ingestion path. Replies are recorded but not sent until `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are set.

Sign-in uses Google. Create an OAuth client (type "Web application") with `http://localhost:4000/api/v1/auth/google/callback` as a redirect URI and set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

## Commands

| Command | Purpose |
|---|---|
| `pnpm build` / `pnpm typecheck` | Build and typecheck every package |
| `pnpm --filter @munshi/api test` | API unit and database integration tests (needs `pnpm infra:up`) |
| `pnpm --filter @munshi/contracts test` | Contract tests |
| `scripts/smoke/*` | End-to-end checks; see [scripts/smoke/README.md](scripts/smoke/README.md) |

CI (`.github/workflows/ci.yml`) applies the migrations to an empty database, builds, typechecks and runs the tests.

## Deployment

Two images, built from the repository root:

```bash
docker build -f apps/api/Dockerfile -t munshi-api .
docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://api.example.com/api/v1 -t munshi-web .
docker run --rm <env> munshi-api node node_modules/@munshi/db/dist/migrate.js   # apply migrations
```

Both run as a non-root user. The API needs PostgreSQL, Redis and a persistent or object-store location for `STORAGE_DIR`. The web image takes `API_INTERNAL_URL` for server-side calls. Put the web app and API under the same registrable domain so the session cookie is first-party.

## Configuration

Everything is read from the environment; `.env.example` lists every variable with comments. Required to boot: `DATABASE_URL`, `REDIS_URL`. Features that need more (Google sign-in, WhatsApp, phone encryption, AI) stay off, with a clear error, until their variables are set.
