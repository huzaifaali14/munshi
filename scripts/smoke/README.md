# Smoke tests

End-to-end checks against a running stack. They create and leave test rows, so use a disposable dev database.

```bash
pnpm infra:up && pnpm db:migrate && pnpm build
node apps/api/dist/main.js &        # needs .env with WHATSAPP_APP_SECRET=dev-app-secret, AI_PROVIDER=mock
bash scripts/smoke/whatsapp.sh      # webhook signatures, replay, linking, delivery statuses
python3 scripts/smoke/receipts.py   # receipt pipeline outcomes (takes ~80s: includes a forced re-run)
python3 scripts/smoke/api.py        # expenses/income API, isolation, idempotency, pagination
```

Run from the repository root. Each script expects an empty database (see the cleanup SQL in the commit history).
