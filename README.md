# Munshi

WhatsApp-first personal organizer: receipts, income, notes, tasks, reminders and documents.

- `apps/api`: NestJS REST API (`/api/v1`)
- `apps/web`: Next.js dashboard
- `packages/contracts`: shared Zod schemas and types
- `packages/db`: SQL migrations and Postgres client
- `docs/`: plan amendments

## Local setup

```bash
cp .env.example .env
pnpm install
pnpm infra:up      # Postgres (5433) + Redis (6380)
pnpm db:migrate
pnpm dev           # API :4000, web :3000
```

Requires Node 22+ and pnpm 9.
