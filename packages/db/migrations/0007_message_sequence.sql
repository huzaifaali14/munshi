-- Arrival order. Provider timestamps have one-second resolution and uuids are random, so neither can
-- order two messages sent in quick succession; this can.
ALTER TABLE inbound_messages ADD COLUMN seq bigserial;
CREATE UNIQUE INDEX inbound_messages_seq ON inbound_messages (seq);
CREATE INDEX inbound_messages_user_seq ON inbound_messages (user_id, seq) WHERE status IN ('received', 'processing');
