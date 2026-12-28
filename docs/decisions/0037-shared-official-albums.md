# ADR-0037: Saved records link to one shared official album; Spotify content is cached, not stored

- Status: accepted (maintainer approved the plan, 2026-12-18); the Spotify terms question under Consequences is open
- Date: 2026-12-18
- Amends: [ADR-0036](0036-official-album-artwork.md),
  [ADR-0019](0019-spotify-discovery-provider.md)

## Context

ADR-0036 kept a record's Spotify match on the user's own `library_items` row, so
every user who saved the same album repeated the lookup and held their own copy
of its cover URL and source URL. Two users with the same album could be shown
different data, and nothing tied their records to a page they had in common.

The goal is the reverse: an album confirmed against Spotify points at one
shared album that everyone sees identically, with each user's scan date,
photos, quantity and notes layered on top. Albums that are not confirmed
against Spotify stay custom entries.

`core.albums` is already global (unique on normalized artist and title), with
releases below it and each user's `library_items` and `library_copies` on top,
so the sharing point exists.

Spotify's developer terms (read 2026-12-18; not legal advice) allow only
temporary caching of metadata and cover art, require the most current data and
a link back to the album on Spotify, and forbid persistent copies, databases or
compilations of Spotify content. The `official_match` JSON from ADR-0036 is
already a gray area under that reading.

## Decision

1. **The shared album carries a verified link, by ID only.** `albums` gets
   `spotify_album_id` (a 22-character Spotify ID, unique per album concept but
   not a unique column) and `official_checked_at` (when a lookup last ran,
   found or not). Migration 028. No new table, so no new row-level policy.
2. **Spotify content is never stored in Postgres.** Cover, tracklist, label and
   the rest are read by ID through the discovery layer's shared, bounded,
   short-lived cache: a fixed 6 hour TTL (Spotify answers every call with
   `max-age=0`, so there is no header to follow), 2000 entries, single-flight
   fetches, a 5 minute negative cache, and no stale fallback. One `apps/discovery`
   replica already serves every user; Redis is added only if that changes.
3. **The link is written only by the server, and only after name agreement.**
   A lookup writes `spotify_album_id` through `linkAlbumToSpotifyAlbum`, which
   updates only an album that has no link yet, so concurrent users agree on the
   first writer and a later lookup cannot swap a link everyone is seeing. A
   Spotify reference a client sent with a confirmation is a hint that is
   verified by name against Spotify's own answer, never trusted for the shared
   row: one user cannot make everyone's "Foo / Bar" show another album's cover.
   Matching stays exact (`pickOfficialAlbumMatch`): no fuzzy similarity.
4. **A miss is shared and expires.** A lookup that found nothing stamps
   `official_checked_at`; for 30 days no user's page repeats it
   (`OFFICIAL_LOOKUP_MEMO_MS`). A provider failure writes nothing, as before.
5. **The user's last word stays per user.** `library_items.official_unlinked_at`
   hides the official album from one user's record and from no one else. `DELETE
/library/{itemId}/official-match` sets it; `POST` clears it and looks again,
   ignoring the memo. Linking and unlinking do not change `updated_at`.
6. **Reads hydrate; the contract keeps its shape.** `LibraryItemResult` gains
   optional `albumId` and `officialAlbumId`. `officialMatch` (cover, source URL)
   and `officialMatchCheckedAt` stay, but the web layer fills them at read time
   from the cache: cache-only with a short timeout on page renders, and bounded
   fetches (at most 12 records, 20 album fetches) from the client resolver. A cold
   or unreachable Spotify leaves the user's photo showing. New discovery route
   `GET /internal/v1/discovery/albums?ids=` serves a batch of summaries so a
   grid never makes a request per record.
7. **Name variants share a page.** Several `albums` rows may carry one Spotify
   ID (two spellings). The oldest row is canonical; the rest redirect to it.
   Nothing is merged destructively.
8. **Unmatched albums are shared custom entries** (the maintainer's choice):
   the same `albums`/`releases` rows are the shared page, labeled "Custom
   entry", with no external art. Notes, photos, quantity and condition are never
   shared; only artist, title and pressing facts (length-limited columns) are.
9. **A shared page at `/albums/{albumId}`.** It shows the official album (with
   the "Open on Spotify" link back) or the custom entry and its recorded
   pressings, and a "Your copy" panel read from the viewer's own rows only:
   list, quantity, saved date, scan date, photos, and a link to the record.

The old `official_match` and `official_match_checked_at` columns are no longer
read or written. Migration 028 backfilled links from them (an album is linked
only where every matched user agreed), turned a user's cleared match into
`official_unlinked_at`, and nulled the stored JSON. A later migration drops the
columns once no running version reads them.

## Alternatives considered

- **Store the Spotify album content once in a shared table.** Fastest reads and
  survives Spotify downtime, but it is a persistent copy of Spotify content,
  which the terms forbid.
- **A separate `official_albums` table keyed by Spotify ID, with `albums`
  pointing at it.** Cleaner for variants, but a new table, a second identity to
  keep in sync, and merge decisions the data does not yet need.
- **Keep per-user matches and share through the cache only.** Does not give two
  users one page, and repeats the lookup per user.
- **Redis for the cache.** Needed only with more than one discovery replica.

## Consequences

- A second user saving a known album costs no provider call for the link; the
  first view of its cover costs at most one cached fetch for everyone.
- Covers and details vanish from a page while Spotify is down or unconfigured
  (the user's photo and names remain); nothing is served stale.
- A wrong shared link has only a per-user escape hatch (unlink). Fixing it for
  everyone needs an operator tool that does not exist yet.
- Shared custom-entry text has no moderation path. The columns are length
  limited and first writer wins; an operator "hide album" switch is a follow-up.
- Open for the maintainer: whether a cache shared between end users counts as
  the temporary caching the terms allow, and whether VinylHound's use is
  non-commercial (the Developer Policy effective 2027-01-07 says commercial
  uses are not permitted for these apps). Choosing a specific Spotify album for
  a record whose names disagree is still not built.
