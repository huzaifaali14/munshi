-- Background document analysis (OCR + type + expiry date). Existing documents are not analysed retroactively.
ALTER TABLE documents
  ADD COLUMN analysis_status   text NOT NULL DEFAULT 'skipped' CHECK (analysis_status IN ('pending','done','failed','skipped')),
  ADD COLUMN analysis_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN analysis_after    timestamptz NOT NULL DEFAULT now();
CREATE INDEX documents_analysis_pending ON documents (analysis_after) WHERE analysis_status = 'pending' AND deleted_at IS NULL;
