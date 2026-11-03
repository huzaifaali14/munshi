-- Needed to count recent sends and failures for monitoring.
ALTER TABLE outbound_messages ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX outbound_created ON outbound_messages (created_at);
