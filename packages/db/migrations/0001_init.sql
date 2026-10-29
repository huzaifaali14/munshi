-- WhatsApp-First Personal Organizer: logical PostgreSQL schema (draft v1)
-- Design notes
--   * Money: bigint minor units + currency code. Positive amounts only; sign comes from transactions.type.
--   * Every user-owned table carries user_id (also on child tables) so row-level security is uniform.
--   * Soft delete via deleted_at; optimistic concurrency via version.
--   * Flexible attributes live in metadata jsonb; core fields stay typed.
--   * Accounts/transfers are deferred; add an accounts table and transactions.account_id later.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============ IDENTITY ============
CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub       text NOT NULL UNIQUE,
  email            text NOT NULL UNIQUE,
  name             text,
  timezone         text NOT NULL DEFAULT 'Asia/Karachi',      -- IANA id
  default_currency char(3) NOT NULL DEFAULT 'PKR',
  locale           text NOT NULL DEFAULT 'en',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);

CREATE TABLE auth_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  user_agent  text,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE whatsapp_accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wa_id            text NOT NULL UNIQUE,                       -- Meta sender identifier
  phone_hash       text NOT NULL UNIQUE,                       -- HMAC(pepper, E.164), lookup only
  phone_e164_enc   bytea NOT NULL,                             -- app-level encrypted, needed to send
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','revoked')),
  verified_at      timestamptz,
  last_inbound_at  timestamptz,                                -- drives 24h service-window checks
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE whatsapp_link_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE user_consents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('whatsapp','email','push')),
  purpose     text NOT NULL CHECK (purpose IN ('service_replies','reminder_templates')),
  granted_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  evidence    jsonb NOT NULL DEFAULT '{}'
);

-- ============ REFERENCE ============
CREATE TABLE currencies (
  code      char(3) PRIMARY KEY,
  exponent  smallint NOT NULL CHECK (exponent BETWEEN 0 AND 4)  -- PKR 2, JPY 0, KWD 3
);

CREATE TABLE categories (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('expense','income')),
  parent_id    uuid REFERENCES categories(id),
  created_by   text NOT NULL DEFAULT 'user' CHECK (created_by IN ('user','system','ai_confirmed')),
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX categories_user_kind_name ON categories (user_id, kind, lower(name)) WHERE archived_at IS NULL;

-- ============ LEDGER ============
CREATE TABLE transactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type               text NOT NULL CHECK (type IN ('expense','income','refund')),
  status             text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','pending_review','void')),
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  currency           char(3) NOT NULL REFERENCES currencies(code),
  occurred_on        date NOT NULL,                            -- user-local calendar date
  counterparty       text,                                     -- merchant / payer
  category_id        uuid REFERENCES categories(id),
  payment_method     text,
  payment_status     text CHECK (payment_status IN ('paid','unpaid','partial')),
  refund_of_id       uuid REFERENCES transactions(id),
  source             text NOT NULL CHECK (source IN ('whatsapp','manual','recurring','import')),
  source_message_id  uuid,                                     -- FK added after inbound_messages
  dedupe_key         text,
  metadata           jsonb NOT NULL DEFAULT '{}',
  version            integer NOT NULL DEFAULT 1,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CONSTRAINT refund_link CHECK (refund_of_id IS NULL OR type = 'refund'),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX transactions_user_date   ON transactions (user_id, occurred_on DESC) WHERE deleted_at IS NULL;
CREATE INDEX transactions_user_status ON transactions (user_id, status)           WHERE deleted_at IS NULL;
CREATE INDEX transactions_user_cat    ON transactions (user_id, category_id, occurred_on);
CREATE INDEX transactions_merchant    ON transactions USING gin (counterparty gin_trgm_ops);

CREATE TABLE transaction_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id   uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  description      text NOT NULL,
  quantity         numeric(12,3) NOT NULL DEFAULT 1,
  unit_price_minor bigint,
  total_minor      bigint NOT NULL
);

CREATE TABLE receipts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id uuid REFERENCES transactions(id),
  storage_key    text NOT NULL,
  sha256         char(64) NOT NULL,                            -- duplicate signal, not identity
  mime_type      text NOT NULL,
  size_bytes     integer NOT NULL,
  review_status  text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','auto_saved','needs_review','confirmed','failed')),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipts_user_hash ON receipts (user_id, sha256);

CREATE TABLE extraction_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type      text NOT NULL,                              -- receipt | document | message
  entity_id        uuid NOT NULL,
  provider         text NOT NULL,
  model            text NOT NULL,
  prompt_version   text NOT NULL,
  schema_version   text NOT NULL,
  output_json      jsonb,
  field_confidence jsonb,
  warnings         jsonb,
  latency_ms       integer,
  cost_micros      bigint,
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recurring_transactions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template     jsonb NOT NULL,                                 -- validated transaction draft
  rrule        text NOT NULL,
  timezone     text NOT NULL,
  next_run_on  date NOT NULL,
  active       boolean NOT NULL DEFAULT true
);

-- ============ BUDGETS & SAVINGS ============
CREATE TABLE budgets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id  uuid NOT NULL REFERENCES categories(id),
  period       daterange NOT NULL,
  limit_minor  bigint NOT NULL CHECK (limit_minor > 0),
  currency     char(3) NOT NULL REFERENCES currencies(code),
  version      integer NOT NULL DEFAULT 1,
  deleted_at   timestamptz,
  EXCLUDE USING gist (user_id WITH =, category_id WITH =, period WITH &&) WHERE (deleted_at IS NULL)
);

CREATE TABLE savings_goals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  target_minor  bigint NOT NULL CHECK (target_minor > 0),
  currency      char(3) NOT NULL REFERENCES currencies(code),
  target_date   date,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','achieved','cancelled')),
  version       integer NOT NULL DEFAULT 1,
  deleted_at    timestamptz
);

CREATE TABLE savings_contributions (                            -- progress is derived from these
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id       uuid NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
  amount_minor  bigint NOT NULL CHECK (amount_minor <> 0),     -- negative = withdrawal
  contributed_on date NOT NULL
);

-- ============ ORGANIZER ============
CREATE TABLE notes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        text,
  content      text NOT NULL,                                  -- original, never overwritten by AI
  ai_summary   text,
  tags         text[] NOT NULL DEFAULT '{}',
  pinned_at    timestamptz,
  archived_at  timestamptz,
  metadata     jsonb NOT NULL DEFAULT '{}',
  search       tsvector GENERATED ALWAYS AS
               (to_tsvector('english', coalesce(title,'') || ' ' || content)) STORED,
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE INDEX notes_search ON notes USING gin (search);
CREATE INDEX notes_tags   ON notes USING gin (tags);

CREATE TABLE tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         text NOT NULL,
  description   text,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  due_at        timestamptz,
  timezone      text,
  completed_at  timestamptz,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);
CREATE INDEX tasks_user_due ON tasks (user_id, due_at) WHERE status = 'open' AND deleted_at IS NULL;

CREATE TABLE reminders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id          uuid REFERENCES tasks(id) ON DELETE CASCADE,
  title            text NOT NULL,
  scheduled_at     timestamptz NOT NULL,
  timezone         text NOT NULL,
  recurrence_rule  text,                                        -- RRULE evaluated in `timezone`
  next_fire_at     timestamptz,
  last_fired_at    timestamptz,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  version          integer NOT NULL DEFAULT 1
);
CREATE INDEX reminders_due ON reminders (next_fire_at) WHERE status = 'active';

CREATE TABLE reminder_deliveries (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reminder_id          uuid NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
  fire_at              timestamptz NOT NULL,
  channel              text NOT NULL CHECK (channel IN ('whatsapp_service','whatsapp_template','email','push','dashboard')),
  outbound_message_id  uuid,
  status               text NOT NULL,
  provider_response    jsonb,
  UNIQUE (reminder_id, fire_at, channel)                        -- retry-safe
);

CREATE TABLE documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key     text NOT NULL,
  filename        text,
  mime_type       text NOT NULL,
  size_bytes      integer NOT NULL,
  sha256          char(64) NOT NULL,
  document_type   text,
  extracted_text  text,
  expiry_date     date,
  status          text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','failed')),
  metadata        jsonb NOT NULL DEFAULT '{}',
  search          tsvector GENERATED ALWAYS AS
                  (to_tsvector('english', coalesce(filename,'') || ' ' || coalesce(extracted_text,''))) STORED,
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
CREATE INDEX documents_search ON documents USING gin (search);
CREATE INDEX documents_expiry ON documents (user_id, expiry_date) WHERE expiry_date IS NOT NULL;

CREATE TABLE entity_links (                                     -- document/note/task <-> transaction etc.
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_type    text NOT NULL, from_id uuid NOT NULL,
  to_type      text NOT NULL, to_id   uuid NOT NULL,
  UNIQUE (user_id, from_type, from_id, to_type, to_id)
);

-- ============ MESSAGING ============
CREATE TABLE inbound_messages (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid REFERENCES users(id) ON DELETE CASCADE,   -- null until sender resolved
  provider_message_id   text NOT NULL UNIQUE,                  -- replay protection
  wa_id                 text NOT NULL,
  message_type          text NOT NULL,
  text                  text,
  media_id              text,
  media_storage_key     text,
  reply_to_provider_id  text,                                  -- WhatsApp context.id
  status                text NOT NULL DEFAULT 'received' CHECK (status IN ('received','processing','done','needs_review','failed')),
  error                 text,
  received_at           timestamptz NOT NULL,
  processed_at          timestamptz
);
CREATE INDEX inbound_user_time ON inbound_messages (user_id, received_at DESC);
ALTER TABLE transactions ADD FOREIGN KEY (source_message_id) REFERENCES inbound_messages(id);

CREATE TABLE message_templates (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  language          text NOT NULL,
  category          text NOT NULL,
  status            text NOT NULL,                              -- pending | approved | rejected
  variables_schema  jsonb NOT NULL DEFAULT '{}',
  UNIQUE (name, language)
);

CREATE TABLE outbound_messages (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_message_id  text UNIQUE,
  send_mode            text NOT NULL CHECK (send_mode IN ('service','template')),
  template_id          uuid REFERENCES message_templates(id),
  in_reply_to          uuid REFERENCES inbound_messages(id),
  entity_type          text,                                   -- lets "undo"/replies resolve a record
  entity_id            uuid,
  status               text NOT NULL DEFAULT 'queued',         -- queued|sent|delivered|read|failed
  error_code           text,
  attempts             integer NOT NULL DEFAULT 0,
  sent_at              timestamptz
);

CREATE TABLE message_actions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  inbound_message_id uuid NOT NULL REFERENCES inbound_messages(id) ON DELETE CASCADE,
  seq                smallint NOT NULL,
  action_type        text NOT NULL,
  payload_json       jsonb NOT NULL,
  entity_type        text,
  entity_id          uuid,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','needs_review','failed','skipped')),
  UNIQUE (inbound_message_id, seq)                              -- retried routing cannot double-create
);

CREATE TABLE pending_actions (                                  -- awaiting user clarification/confirmation
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  inbound_message_id uuid REFERENCES inbound_messages(id),
  action_type        text NOT NULL,
  payload_json       jsonb NOT NULL,
  expires_at         timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','confirmed','cancelled','expired'))
);

CREATE TABLE conversation_state (
  user_id                 uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pending_action_id       uuid REFERENCES pending_actions(id),
  last_context_message_id uuid REFERENCES outbound_messages(id),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- ============ PLATFORM ============
CREATE TABLE idempotency_keys (
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key            text NOT NULL,
  request_hash   text NOT NULL,
  response_json  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE outbox (                                           -- written in the same tx as the domain change
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          text NOT NULL,
  payload_json  jsonb NOT NULL,
  dedupe_key    text NOT NULL,
  status        text NOT NULL DEFAULT 'pending',
  available_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);

CREATE TABLE processing_jobs (                                  -- visibility ledger; BullMQ is the executor
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  job_type    text NOT NULL,
  entity_id   uuid,
  status      text NOT NULL,                                    -- queued|running|done|failed|dead
  attempts    integer NOT NULL DEFAULT 0,
  last_error  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE exports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  format       text NOT NULL,
  status       text NOT NULL DEFAULT 'queued',
  storage_key  text,
  expires_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_usage (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day          date NOT NULL,
  calls        integer NOT NULL DEFAULT 0,
  cost_micros  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE audit_logs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_type   text NOT NULL CHECK (actor_type IN ('user','system','ai','admin')),
  action       text NOT NULL,
  entity_type  text,
  entity_id    uuid,
  metadata     jsonb NOT NULL DEFAULT '{}',                     -- no secrets, no full receipt text
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity ON audit_logs (entity_type, entity_id);

-- ============ ROW-LEVEL SECURITY ============
-- App sets: SET LOCAL app.user_id = '<uuid>' at the start of each request/job transaction.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'whatsapp_accounts','user_consents','categories','transactions','transaction_items','receipts',
    'extraction_runs','recurring_transactions','budgets','savings_goals','savings_contributions',
    'notes','tasks','reminders','reminder_deliveries','documents','entity_links','inbound_messages',
    'outbound_messages','message_actions','pending_actions','idempotency_keys','outbox','exports'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY user_isolation ON %I USING (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
