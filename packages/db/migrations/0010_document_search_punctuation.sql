-- The English parser treats "warranty.pdf" as a single host-like token, so searching "warranty" missed such files.
-- Separators in titles and filenames become spaces before indexing.
DROP INDEX documents_search;
ALTER TABLE documents DROP COLUMN search;
ALTER TABLE documents ADD COLUMN search tsvector GENERATED ALWAYS AS
  (to_tsvector('english',
     regexp_replace(coalesce(title,'') || ' ' || coalesce(filename,''), '[._/\\-]+', ' ', 'g') || ' ' || coalesce(extracted_text,''))) STORED;
CREATE INDEX documents_search ON documents USING gin (search);
