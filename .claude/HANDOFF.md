# Munshi handoff (2026-12-23)

Munshi is a WhatsApp-first personal organizer: notes, tasks, reminders, expenses, income and documents, all managed from chat. There is also a web dashboard.

- Repo: `~/Projects/munshi`, branch `feat/scaffold-monorepo`, remote https://github.com/huzaifaali14/munshi.git. The repo is **public**, so never commit secrets.
- State: everything is committed and pushed. HEAD is `3020b16`, and production runs that same commit.
- Untracked and must stay that way: `.claude/` (this file, `launch.json`, `handoff-tools/`). Also keep `apps/reader/wheels/`, which is gitignored.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit, push or deploy only when the user asks. The usual flow: fix, test, ask "commit, push and deploy?", and on yes do all three.

## Layout

- pnpm monorepo:
  - `apps/api`: NestJS. Tests run with `pnpm --filter @munshi/api test` (tsx --test) and type checks with `typecheck`.
  - `apps/web`: Next 15, Yantra console design.
  - `apps/reader`: Python service that reads documents (OCR) and transcribes voice notes, with free local tools.
  - `packages/contracts`: zod schemas.
  - `packages/db`: SQL migrations in `packages/db/migrations`, currently up to 0016.
- Chat flow (`apps/api/src/modules/orchestration/`):
  - `orchestrator.service.ts` handles fixed commands first: undo, corrections, open questions, bulk delete, delete by name, links, bare lists. Anything else goes to the agent.
  - `agent.service.ts`: the model (OpenAI, `AI_PROVIDER=openai`) only *proposes* writes through tools.
  - `grounding.ts` (`narrowToUser`, `groundingProblem`) refuses writes whose text or amounts aren't in the user's own words.
  - The orchestrator then executes the writes. `message_actions` gives idempotency and a 10-minute undo.
  - `pending_actions` holds open questions: `pick_item`, `confirm_items`, `date_clarification`, `attachment_choice`, `save_text` (15 minutes). `action_type` is free text, so a new kind needs no migration.
  - `text-choice.ts` has the deterministic helpers:
    - `parseBareList` / `asBareText` / `textQuestion` drive the "what should I do with this list" question (note, document, expense, tasks, don't save).
    - `moneyDirection` reads which way money moved (sent/paid/charged/debited/"from your account" means expense; received/credited/"to your account" means income) and overrides the model's choice of expense or income.
  - The server's own past replies go into model history prefixed `(server result)`. The model sometimes copies them instead of calling a tool:
    - `copiesServerReply` retries the message without history.
    - `CLAIMS_CHANGE` catches the model claiming a change it never made.
    - Bot questions (menus) are filtered out of history.

## Latest fixes (this session, all deployed)

1. `495061d`: a bare list sent after an expense was treated as an expense, and its "1." markers were read as amounts. Now the bot asks what to do with the list. List markers no longer count as amounts, and a stray "yes" no longer gets the amount question.
2. `29e9b1a`: a bank SMS sent right after a similar saved one got "I didn't receive a request for any changes", because the model copied the earlier "Saved expense" reply. It now retries without history. A prompt rule says pasted bank or card alerts are expenses.
3. `3020b16`: "PKR 2,500 sent to M.ARMAN … from your AC#" was saved as income. `moneyDirection` now decides the type.
4. Data fix in production, at the user's request: all 13 December income rows for user `9032bf88-1b58-4663-b570-ceafb47aeaeb` were changed to `type='expense'`. Their ids are in `handoff-tools/income-to-expense-ids.txt`, so it can be reversed. No income rows remain.

## Known gaps and ideas (not started)

- No duplicate guard: pasting the same bank SMS twice saves it twice. The TID or the exact same text could be used to dedupe, or to ask "already saved, add again?". The user probably has duplicates now, for example two H.ALI 650 entries on 18 Dec.
- "Expense\nExpense\n<same SMS>" once made the model call `confirm_expense`, which replied "I couldn't find an expense waiting for review". The reply is confusing, but nothing breaks.
- "i bought tiles" (no amount) gets a slightly odd model-worded question.
- Expenses saved from bank SMS often have no category (they show as "-" or "Other").
- Nothing from this session has been tried through real WhatsApp, only through the fake-WhatsApp harness below.

## Production

- k3s on Oracle (`ubuntu@80.225.252.2`), namespace `munshi`. Site: https://80-225-252-2.sslip.io (health check: `/api/v1/health`).
- Deploy, which wraps `deploy/k8s/deploy.sh` with an image pre-pull and 4 retries. It takes several minutes, so run it in the background:

  ```bash
  bash ~/Projects/munshi/.claude/handoff-tools/deploy.sh
  ```

- Check what production is running:

  ```bash
  ssh -i ~/Documents/oracle-ssh-2/ssh-key-2026-10-29.key ubuntu@80.225.252.2 "sudo k3s kubectl -n munshi get deploy -o wide"
  ```

- Database: `sudo k3s kubectl -n munshi exec -i postgres-0 -- sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB'`. Read freely, but ask the user before any write.
- API logs: `kubectl -n munshi logs deploy/api -c api`.

## Local testing (handoff-tools/)

- An isolated test stack: Postgres on port 5434 and Redis on 6381 (`compose.yml` and `env.sh`, project `munshitest`, tmpfs). Never use the dev database.
- Port 5433 belongs to another project (`production-rag-postgres`); leave it alone.
- Start the stack:

  ```bash
  . ~/Projects/munshi/.claude/handoff-tools/env.sh && cd ~/Projects/munshi && docker compose up -d postgres redis
  ```

- Build the API: `pnpm --filter @munshi/api build`.
- `api.sh DB live|fake|mock` creates and migrates the database `DB`, then starts the API on port 4000. With `live` it uses the real model from `.env`, so load `.env` first: `set -a; . ./.env; set +a`.
- `live.py DB <section>...` sends messages to the real model through a fake WhatsApp server and prints the replies and the database state. Sections: `dir`, `sms`, `bare`, `notes`, `docs`, `money`, `shop`, and others. Add a section to reproduce a user's screenshot.
- `suites.sh agent changes undo orchestration hardening organizer`: smoke suites from `scripts/smoke/`. All passed at `3020b16`. The other suites (`reports`, `search_export`, `documents`, `attachments`, `whatsapp_media`, `analytics`, `api`, `send_document`) passed on earlier commits.
- Unit tests: run with `DATABASE_URL=$TEST_BASE/<db>` set, or the row-level security tests fail. 277 passed at `3020b16`.
- When done, stop the API (`pkill -f "node apps/api/dist/main.js"`) and run `docker compose down -v`, with `env.sh` loaded.

## User preferences

- Terse, plain answers that lead with the answer.
- Ask at most one question, and only when blocked.
- Never claim something was tested when it wasn't.
- Ask before destructive or production-data changes.
- The user's email is private.
