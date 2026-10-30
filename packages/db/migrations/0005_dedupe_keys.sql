-- Lets a retried WhatsApp message (or a multi-action message) create each record at most once.
ALTER TABLE notes ADD COLUMN dedupe_key text;
ALTER TABLE tasks ADD COLUMN dedupe_key text;
ALTER TABLE reminders ADD COLUMN dedupe_key text;

CREATE UNIQUE INDEX notes_dedupe ON notes (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE UNIQUE INDEX tasks_dedupe ON tasks (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE UNIQUE INDEX reminders_dedupe ON reminders (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
