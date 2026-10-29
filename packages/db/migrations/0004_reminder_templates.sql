-- Reminder template for sends outside the 24h customer service window. Stays 'pending' (unused)
-- until Meta approves it; then: UPDATE message_templates SET status = 'approved' WHERE name = 'munshi_reminder';
INSERT INTO message_templates (name, language, category, status, variables_schema)
VALUES ('munshi_reminder', 'en', 'UTILITY', 'pending', '{"body": ["reminder_title"]}')
ON CONFLICT (name, language) DO NOTHING;

ALTER TABLE reminder_deliveries ADD COLUMN acknowledged_at timestamptz;
CREATE INDEX reminder_deliveries_inbox ON reminder_deliveries (user_id) WHERE channel = 'dashboard' AND acknowledged_at IS NULL;
