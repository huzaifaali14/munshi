-- Refuses to run while any plaintext phone number is left, so the backfill cannot be forgotten.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM inbound_messages WHERE wa_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM outbound_messages WHERE recipient_wa_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM whatsapp_accounts WHERE wa_id IS NOT NULL) THEN
    RAISE EXCEPTION 'plaintext wa_id values remain: run "pnpm --filter @munshi/api wa:backfill" first';
  END IF;
END $$;
ALTER TABLE inbound_messages DROP COLUMN wa_id;
ALTER TABLE outbound_messages DROP COLUMN recipient_wa_id;
ALTER TABLE whatsapp_accounts DROP COLUMN wa_id;
ALTER TABLE inbound_messages ALTER COLUMN wa_hash SET NOT NULL, ALTER COLUMN wa_enc SET NOT NULL;
