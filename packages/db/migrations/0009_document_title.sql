-- Vault documents get a user-editable title that is searchable; one live copy per file content per user.
DROP INDEX documents_search;
ALTER TABLE documents DROP COLUMN search;
ALTER TABLE documents ADD COLUMN title text;
ALTER TABLE documents ADD COLUMN search tsvector GENERATED ALWAYS AS
  (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(filename,'') || ' ' || coalesce(extracted_text,''))) STORED;
CREATE INDEX documents_search ON documents USING gin (search);
CREATE UNIQUE INDEX documents_user_sha ON documents (user_id, sha256) WHERE deleted_at IS NULL;
