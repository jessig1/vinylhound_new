-- Up Migration
-- A saved record's official (Spotify) album becomes a property of the shared
-- album row, not of each user's library item (ADR-0037, amending ADR-0036).
--
-- `albums` is already global (unique on normalized artist + title), so a link
-- written once is read by every user whose records sit on that album. Only the
-- Spotify album ID is stored: cover art, tracklist and the like are fetched by
-- ID through the discovery service's shared short-lived cache, because
-- Spotify's developer terms allow temporary caching of that content but not a
-- persistent copy of it.
--
--   albums.spotify_album_id    verified link to the Spotify album; written only
--                              by the server after a lookup whose artist and
--                              title agreed. Not unique: two spellings of one
--                              album may both point at the same Spotify album.
--   albums.official_checked_at when a lookup last ran on this album, found or
--                              not. A fresh value with no link means "looked,
--                              nothing there" for every user until it ages out.
--   library_items.official_unlinked_at
--                              the user hid the official album for their own
--                              record; it never changes what anyone else sees.
ALTER TABLE core.albums
  ADD COLUMN spotify_album_id varchar(22),
  ADD COLUMN official_checked_at timestamptz;

ALTER TABLE core.albums
  ADD CONSTRAINT albums_spotify_album_id_check
  CHECK (spotify_album_id IS NULL OR spotify_album_id ~ '^[A-Za-z0-9]{22}$');

CREATE INDEX albums_spotify_album_id_idx
  ON core.albums (spotify_album_id)
  WHERE spotify_album_id IS NOT NULL;

ALTER TABLE core.library_items
  ADD COLUMN official_unlinked_at timestamptz;

-- Backfill 1: an album whose records were matched (migration 027) to exactly one
-- Spotify album is linked to it. Those matches were written by the server after
-- a name-agreement check, unlike a catalog reference a client sent with a
-- confirmation, so they are safe to share. An album its users disagree about
-- stays unlinked and is looked up again.
UPDATE core.albums AS album
SET spotify_album_id = linked.spotify_album_id,
    official_checked_at = linked.checked_at
FROM (
  SELECT release.album_id,
         min(item.official_match ->> 'albumId') AS spotify_album_id,
         max(item.official_match_checked_at) AS checked_at
  FROM core.library_items AS item
  JOIN core.releases AS release ON release.id = item.release_id
  WHERE item.official_match IS NOT NULL
  GROUP BY release.album_id
  HAVING count(DISTINCT item.official_match ->> 'albumId') = 1
) AS linked
WHERE album.id = linked.album_id
  AND linked.spotify_album_id ~ '^[A-Za-z0-9]{22}$';

-- Backfill 2: a record that was checked but holds no match either found nothing
-- or had its match cleared by the user, and the old columns cannot say which.
-- Where its album is now linked, keep the user's last word (ADR-0036): treat it
-- as unlinked for that user, who can still look again.
UPDATE core.library_items AS item
SET official_unlinked_at = item.official_match_checked_at
FROM core.releases AS release
JOIN core.albums AS album ON album.id = release.album_id
WHERE release.id = item.release_id
  AND album.spotify_album_id IS NOT NULL
  AND item.official_match IS NULL
  AND item.official_match_checked_at IS NOT NULL;

-- Backfill 3: an unlinked album every checked record agrees found nothing keeps
-- that answer, so it is not looked up again the moment it is shown.
UPDATE core.albums AS album
SET official_checked_at = checked.checked_at
FROM (
  SELECT release.album_id,
         max(item.official_match_checked_at) AS checked_at
  FROM core.library_items AS item
  JOIN core.releases AS release ON release.id = item.release_id
  WHERE item.official_match_checked_at IS NOT NULL
  GROUP BY release.album_id
  HAVING bool_and(item.official_match IS NULL)
) AS checked
WHERE album.id = checked.album_id
  AND album.spotify_album_id IS NULL
  AND album.official_checked_at IS NULL;

-- Stop keeping Spotify content (cover and source URLs) per user. The columns
-- themselves are dropped by a later migration, once no running version reads
-- them (expand, then contract).
UPDATE core.library_items
SET official_match = NULL
WHERE official_match IS NOT NULL;

-- Down Migration
-- The stored matches are not restored: they are provider content that this
-- change deliberately stopped keeping. Records are marked unchecked so the
-- previous version looks them up again instead of treating them as "no match".

UPDATE core.library_items
SET official_match_checked_at = NULL;

ALTER TABLE core.library_items
  DROP COLUMN IF EXISTS official_unlinked_at;

DROP INDEX IF EXISTS core.albums_spotify_album_id_idx;

ALTER TABLE core.albums
  DROP CONSTRAINT IF EXISTS albums_spotify_album_id_check;

ALTER TABLE core.albums
  DROP COLUMN IF EXISTS official_checked_at,
  DROP COLUMN IF EXISTS spotify_album_id;
