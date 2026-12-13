-- Up Migration
-- ADR-0035 amendment: the user's explicit "Wrong album" mark on a suggestion.
-- It needs no correct answer and works before or after confirmation. The
-- scans table's existing RLS policy and grants cover the new column.
ALTER TABLE scan.scans
  ADD COLUMN marked_wrong_at timestamptz;

-- Down Migration

ALTER TABLE scan.scans
  DROP COLUMN marked_wrong_at;
