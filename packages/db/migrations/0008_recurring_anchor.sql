-- Recurring transactions keep the original start date so "the 31st" does not drift after a short month.
ALTER TABLE recurring_transactions
  ADD COLUMN anchor_on  date NOT NULL DEFAULT current_date,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;
ALTER TABLE recurring_transactions ALTER COLUMN anchor_on DROP DEFAULT;
CREATE INDEX recurring_due ON recurring_transactions (next_run_on) WHERE active AND deleted_at IS NULL;
