INSERT INTO currencies (code, exponent) VALUES
  ('PKR', 2), ('USD', 2), ('EUR', 2), ('GBP', 2), ('AED', 2), ('SAR', 2), ('INR', 2),
  ('CAD', 2), ('AUD', 2), ('CNY', 2), ('TRY', 2), ('QAR', 2), ('OMR', 3), ('KWD', 3), ('BHD', 3), ('JPY', 0)
ON CONFLICT (code) DO NOTHING;

-- One receipt row per WhatsApp message makes retried processing idempotent.
ALTER TABLE receipts ADD COLUMN inbound_message_id uuid UNIQUE REFERENCES inbound_messages(id);
ALTER TABLE receipts ADD COLUMN failure_reason text;
