# ADR-0038: A star rating belongs to the album, one per user, saved or not

- Status: accepted for the data model (the maintainer chose it, 2026-12-30: rate
  an album without saving it, one rating per album independent of the library);
  the details below were written with the implementation and are unreviewed.
  Implemented on `main` in `05d5e01`.
- Date: 2026-12-30
- Amended by: [ADR-0039](0039-community-album-ratings.md) (decision 6: ratings
  are now aggregated anonymously)
- Builds on: [ADR-0021](0021-favorites-and-playlists.md),
  [ADR-0037](0037-shared-official-albums.md),
  [ADR-0036](0036-official-album-artwork.md)

## Context

A collector wants to rate an album from 1 to 5, from the collection, the
wishlist and Discover. Where that number lives decides what can be rated:

- `albums` is shared by every user (ADR-0037), so a column there would be one
  rating for everybody. A rating is personal.
- A `library_items` row is one user's saved relationship to one _release_ (a
  pressing). One album can have several of a user's records, and a Discover
  album has none until it is saved.

The first version kept the rating on the record (`library_items.rating`,
migration 029), like a favorite. That meant an album had to be saved before it
could be rated, and each pressing carried its own number. The maintainer asked
for rating on Discover as well and chose the alternative: **rate without
saving**, one rating per album per user, independent of the library.

## Decision

1. **A table keyed by user and Spotify album.** `core.album_ratings (user_id,
spotify_album_id, rating, created_at, updated_at)`, primary key
   `(user_id, spotify_album_id)`, `rating` constrained to 1 to 5, `user_id`
   `ON DELETE CASCADE` (migration 030). The Spotify album ID is the one identity
   a Discover album has before it is saved. Only the ID is stored, never Spotify
   content (ADR-0037). The table has its own row-level policy for
   `vinylhound_core_app`, as migration 023 requires of every new core table.
2. **Two writes, one rating.**
   `PUT /ratings/spotify-albums/{albumId}` with `{ rating: 1..5 | null }` rates
   or clears an album, saved or not. It is idempotent by value: sending the
   stored rating changes nothing, and clearing an unrated album is a no-op.
   `PATCH /library/{itemId}` keeps accepting `rating`: on a record whose album
   has a verified Spotify link (and whose owner has not hidden it) it writes the
   same album rating, so the record page, the grid cards and Discover cannot
   disagree.
3. **A record reads its album's rating.** `LibraryItemResult.rating` is the
   album rating joined through the shared album's verified link
   (`albums.spotify_album_id`, ADR-0037), falling back to the record's own
   `library_items.rating`. That column (migration 029) is kept for the records
   with no album to rate: custom entries, and records whose owner hid the
   official album (`official_unlinked_at`, ADR-0036), which read as custom. The
   join is on the verified link only. `catalog_references` can hold several
   Spotify IDs for one album, and joining it would multiply rows.
4. **Migration 030 moves existing ratings up.** A record rating on a linked,
   unhidden album becomes that album's rating (the most recently updated record
   wins when a user holds several pressings) and the record's own value is
   cleared. Records without a link keep theirs. The Down migration copies album
   ratings back onto the user's linked records; a rating of an album the user
   never saved has no record to return to and is lost.
5. **Bounded and serialized.** A user may rate up to
   `MAX_ALBUM_RATINGS_PER_USER` (10,000) albums, enforced under a per-user
   advisory lock so two concurrent first-time ratings cannot both take the last
   slot (`album_rating_limit`, HTTP 409). Changing or clearing a held rating is
   never refused.
6. **Private, and not aggregated (amended by ADR-0039).** A rating is read as
   its own only from the viewer's own rows. This decision first said nothing
   averages across users, as a cross-user read of personal data that needed its
   own decision; ADR-0039 is that decision (anonymous averages, five raters
   minimum). The account export carries
   `albumRatings` (including albums the user never saved), and deleting the
   account removes them through the cascade.
7. **Optional fields and new endpoints only (ADR-0022).**
   `LibraryItemResult.rating` and the export's `rating` stay plain optional;
   `albumRatings` on the export is optional; `GET /ratings/spotify-albums?ids=`
   (1 to 50 IDs, only rated albums returned) and the PUT above are new. CSV
   export appends a `rating` column last and carries the rating a record shows.
8. **One control everywhere.** A radio group of five stars, so the arrow keys and
   screen readers work natively. The full variant clears with a **Clear
   rating** button; the compact variant on cards has no room for one, so
   choosing the chosen star again clears it. It appears on a record's page, the
   shared album page (once for a linked album, even with no saved record; once
   per record for custom entries), the collection and wishlist grid cards, and
   Discover's result cards, an artist's discography and an album's page. The
   dashboard's search suggestions do not rate: the rows are too small for
   targets that meet the 24px minimum.

## Alternatives considered

- **Rating on the record only** (the first version). Needs the album saved and
  gives each pressing its own number. Rejected by the maintainer.
- **A column on `albums`.** Shared by every user. Wrong by construction.
- **Key by `albums.id`.** An album that is only a Discover result has no row, and
  creating one on a rating would put rows in the shared catalog for albums
  nobody saved.
- **Join through `catalog_references`.** Reads a record's rating before its link
  is verified, at the price of several references per album multiplying rows.
- **0 to 5, with 0 meaning unrated.** Ambiguous in an API and a special case in
  every read. `NULL` (an absent row) says it directly.
- **Half stars or a 10-point scale.** The request was 1 to 5.

## Consequences

- A record saved from Discover reads its album's rating only once the album's
  Spotify link is verified, which the official-match pass normally does the
  first time the record is listed. Until then the record shows its own value, so
  an album rated on Discover and then saved can appear unrated for a moment. A
  rating given to that record in the same window is stored on the record and is
  hidden by the album's own rating once the link exists.
- Pressings of one album share one rating, and rating one rates the album.
- Removing a record keeps the album's rating; saving the album again finds it.
- The PUT accepts any well-formed Spotify ID without calling Spotify, so an ID
  Spotify does not know is a rating nothing displays. The cap bounds it.
- A request carrying `rating` to the new endpoints is rejected by a replica
  still on the previous version (`npm run check:contracts` reports it, and does
  not enforce it). It only matters for the minutes of a rolling deploy, when a
  page served by a new replica can reach an old one.
- There is no sort or filter by rating yet, and no rating on the dashboard's
  suggestions.
