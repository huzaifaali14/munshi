-- What the assistant answered, kept so the next message can be understood in context ("tomorrow 5pm" after "when exactly?").
ALTER TABLE inbound_messages ADD COLUMN reply_text text;
