-- Up Migration
-- A rating belongs to the album, not to one saved pressing of it (ADR-0038,
-- amending migration 029): a collector can rate any Spotify album from Discover
-- without saving it, and the rating is the same one however many pressings they
-- hold or whether they hold any.
--
-- The key is the Spotify album ID, the only identity a Discover album has before
-- it is saved. Only the ID is stored (ADR-0037: no Spotify content in Postgres).
-- A saved record reads its album's rating through the verified link on its shared
-- album (`albums.spotify_album_id`); a record with no link -- a custom entry, or
-- one whose owner hid the official album -- keeps the record-level rating from
-- migration 029, which is why that column stays.
--
-- The rating is private to its owner and is removed with the account, which the
-- cascade on user_id does without any new deletion code.
CREATE TABLE core.album_ratings (
  user_id uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
  spotify_album_id varchar(22) NOT NULL,
  rating smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, spotify_album_id),
  CONSTRAINT album_ratings_rating_check CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT album_ratings_spotify_album_id_check
    CHECK (spotify_album_id ~ '^[A-Za-z0-9]{22}$')
);

-- A new table needs its own row-level policy: unlike GRANTs, Postgres has no
-- default-privileges equivalent for RLS (migration 023).
ALTER TABLE core.album_ratings ENABLE ROW LEVEL SECURITY;
CREATE POLICY core_app_full_access ON core.album_ratings
  FOR ALL TO vinylhound_core_app USING (true) WITH CHECK (true);

-- Move the record-level ratings that sit on a Spotify-linked album up to the
-- album. A user with several pressings of one album keeps the rating from the
-- record they changed most recently. A record whose owner hid its official album
-- reads as a custom entry (ADR-0036), so it keeps its own rating.
INSERT INTO core.album_ratings
  (user_id, spotify_album_id, rating, created_at, updated_at)
SELECT DISTINCT ON (item.user_id, album.spotify_album_id)
  item.user_id, album.spotify_album_id, item.rating, item.updated_at, item.updated_at
FROM core.library_items AS item
JOIN core.releases AS release ON release.id = item.release_id
JOIN core.albums AS album ON album.id = release.album_id
WHERE item.rating IS NOT NULL
  AND item.official_unlinked_at IS NULL
  AND album.spotify_album_id IS NOT NULL
ORDER BY item.user_id, album.spotify_album_id, item.updated_at DESC;

UPDATE core.library_items AS item
SET rating = NULL
FROM core.releases AS release
JOIN core.albums AS album ON album.id = release.album_id
WHERE release.id = item.release_id
  AND item.rating IS NOT NULL
  AND item.official_unlinked_at IS NULL
  AND album.spotify_album_id IS NOT NULL;

-- Down Migration

-- Give each linked record its album's rating back before the table goes. A
-- rating on an album the user never saved has no record to return to and is lost.
UPDATE core.library_items AS item
SET rating = rated.rating
FROM core.releases AS release
JOIN core.albums AS album ON album.id = release.album_id
JOIN core.album_ratings AS rated ON rated.spotify_album_id = album.spotify_album_id
WHERE release.id = item.release_id
  AND rated.user_id = item.user_id
  AND item.official_unlinked_at IS NULL
  AND item.rating IS NULL;

DROP TABLE IF EXISTS core.album_ratings;
