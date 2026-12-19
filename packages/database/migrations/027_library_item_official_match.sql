-- Up Migration
-- The official release a saved record was matched to (album concept only,
-- ADR-0019), with its provider artwork, so grids can show the official cover
-- and keep the user's own photos for the record's profile.
--
-- `official_match` is JSON because it is a snapshot of provider data, read
-- whole and never queried by field. `official_match_checked_at` records that a
-- lookup ran (or that the user cleared the match), so a record that found
-- nothing is not looked up again on every page view. Both are nullable: every
-- existing record starts unchecked and is resolved the next time it is shown.
ALTER TABLE core.library_items
  ADD COLUMN official_match jsonb,
  ADD COLUMN official_match_checked_at timestamptz;

ALTER TABLE core.library_items
  ADD CONSTRAINT library_items_official_match_check
  CHECK (official_match IS NULL OR jsonb_typeof(official_match) = 'object');

-- Down Migration

ALTER TABLE core.library_items
  DROP CONSTRAINT IF EXISTS library_items_official_match_check;

ALTER TABLE core.library_items
  DROP COLUMN IF EXISTS official_match_checked_at,
  DROP COLUMN IF EXISTS official_match;
