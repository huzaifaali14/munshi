-- Row-level security model:
--   * System code (auth, webhook ingestion, workers) connects as the owner role and bypasses RLS.
--   * User-scoped code runs `SET LOCAL ROLE munshi_app` plus `set_config('app.user_id', ...)`, so RLS applies.
-- FORCE is therefore removed: with FORCE the owner would also be filtered, which breaks webhook ingestion
-- (the sender is not yet resolved to a user).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'whatsapp_accounts','user_consents','categories','transactions','transaction_items','receipts',
    'extraction_runs','recurring_transactions','budgets','savings_goals','savings_contributions',
    'notes','tasks','reminders','reminder_deliveries','documents','entity_links','inbound_messages',
    'outbound_messages','message_actions','pending_actions','idempotency_keys','outbox','exports'
  ] LOOP
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'munshi_app') THEN
    CREATE ROLE munshi_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT munshi_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO munshi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO munshi_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO munshi_app;

-- Replies to not-yet-linked senders (e.g. "invalid code") have no user.
ALTER TABLE outbound_messages ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE outbound_messages ADD COLUMN recipient_wa_id text;
CREATE INDEX outbound_provider_msg ON outbound_messages (provider_message_id);
