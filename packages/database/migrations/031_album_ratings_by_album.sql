-- Up Migration
-- Community averages (ADR-0039) group every user's ratings by album, which the
-- primary key (user_id first) cannot serve: without this index each ratings page
-- would read the whole table. Carrying `rating` lets the grouping be answered
-- from the index alone.
CREATE INDEX album_ratings_spotify_album_id_idx
  ON core.album_ratings (spotify_album_id, rating);

-- Down Migration
DROP INDEX IF EXISTS core.album_ratings_spotify_album_id_idx;
