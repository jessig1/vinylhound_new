-- Up Migration
-- A star rating from 1 to 5 on a saved record (ADR-0038).
--
-- Like a favorite (ADR-0021), a rating is an attribute of the user's own saved
-- relationship to a release -- the existing library_items row -- not a table of
-- its own. It is private to the user, so it needs no new row-level policy: the
-- policies and grants on library_items already cover every column. Removing the
-- record removes the rating with it, and account export and deletion reach it
-- through the row they already handle.
--
-- NULL means "not rated", which is the state of every existing record. There is
-- no zero: clearing a rating sets it back to NULL, so a stored value is always a
-- deliberate 1 to 5.
ALTER TABLE core.library_items
  ADD COLUMN rating smallint;

ALTER TABLE core.library_items
  ADD CONSTRAINT library_items_rating_check
  CHECK (rating IS NULL OR rating BETWEEN 1 AND 5);

-- Down Migration

ALTER TABLE core.library_items
  DROP CONSTRAINT IF EXISTS library_items_rating_check;

ALTER TABLE core.library_items
  DROP COLUMN IF EXISTS rating;
