-- Name of a document sent over WhatsApp, kept so the vault entry can use it.
ALTER TABLE inbound_messages ADD COLUMN media_filename text;
