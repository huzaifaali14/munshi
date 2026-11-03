-- Phone numbers (WhatsApp ids) stop being stored in plaintext. Lookups use an HMAC blind index and the number
-- itself is kept AES-GCM encrypted. This step is additive; run the backfill (pnpm --filter @munshi/api wa:backfill)
-- before migration 0015 drops the plaintext columns.
ALTER TABLE inbound_messages ADD COLUMN wa_hash text, ADD COLUMN wa_enc bytea;
ALTER TABLE inbound_messages ALTER COLUMN wa_id DROP NOT NULL;
CREATE INDEX inbound_wa_hash_time ON inbound_messages (wa_hash, received_at) WHERE wa_hash IS NOT NULL;
ALTER TABLE outbound_messages ADD COLUMN recipient_hash text;
ALTER TABLE whatsapp_accounts ALTER COLUMN wa_id DROP NOT NULL;
