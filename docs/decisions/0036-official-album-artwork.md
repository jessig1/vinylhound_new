# ADR-0036: Official album artwork for saved records; the user's photos stay on the record's profile

- Status: accepted (maintainer, 2026-12-18). Amended by [ADR-0037](0037-shared-official-albums.md): the match moves from the library item to the shared album, and Spotify content is cached rather than stored (decisions 1, 4, 5 and 7 below read as ADR-0037 describes).
- Date: 2026-12-18
- Amends: [ADR-0019](0019-spotify-discovery-provider.md)

## Context

A saved record's cover has been the first photo the user took of it, in every
grid and on its profile. That is the right fallback and the wrong default:
a hand-held photo of a sleeve is not the album's artwork, and a record saved
from `/discover` (no scan) had no cover at all.

Scanned records carry no catalog ID. The scan review's MusicBrainz and Spotify
attachments are optional, and a library check found none on the five scanned
records in use, so there is no ID to derive official art from. The title a scan
read can also be wrong (one saved title was a garbled model answer), so a
lookup by name can find the wrong album.

## Decision

1. **A record may carry an official match**: the Spotify album (album concept
   only, ADR-0019) with its cover URL, source URL and match time. It is stored
   on `library_items` (`official_match`, `official_match_checked_at`,
   migration 027), not in the `confirmed_release` snapshot. That snapshot is
   what the user reviewed and confirmed; the match is provider data attached
   afterward, replaceable, and never evidence of a pressing.
2. **Grids, the dashboard and the profile use the official cover when there
   is one** and fall back to the user's photo when there is none or the image
   fails to load. Every photo the user took of the record is listed on its
   profile under "Your photos".
3. **Matching is server-side, lazy, and only when confident.** `POST
/library/official-matches` looks up records a page is showing that have never
   been checked, a bounded few at a time. A record saved from Spotify reads
   its own album by ID; anything else is searched by artist and title and
   accepted only when both agree after normalization (case, punctuation,
   "the"/"and", edition suffixes). There is no fuzzy similarity, so a garbled
   title finds nothing and keeps the photo (`pickOfficialAlbumMatch`,
   `@vinylhound/domain`).
4. **A lookup that found nothing is remembered; one that failed is not.**
   `official_match_checked_at` stops repeat lookups for a "no match" answer. A
   provider that is down, rate limited or unconfigured leaves the record
   unchecked so it is tried again later, and the request stops at the first
   such failure.
5. **The user has the last word.** `DELETE /library/{itemId}/official-match`
   clears a wrong match and marks the record checked, so it is not matched
   again; `POST` on the same path looks again on request. An automatic lookup
   writes only while the record is unchecked, so one that was in flight cannot
   put back a match the user just cleared.
6. **Setting a match does not change `updated_at`.** It is the "recent" sort
   key and cursor; attaching provider data must not reorder the user's
   collection.
7. **No request carries a cover URL.** The server writes it from a discovery
   response it read itself, so a client cannot store an arbitrary image URL.

## Alternatives considered

- **Match when a scan is confirmed.** The confirmation is an idempotent,
  multi-hop pipeline across two databases; adding a provider call to the request
  would change its fingerprint between retries, and the worker has no Spotify
  credentials. A separate step on the saved record covers scans, Discover saves
  and existing records through one path.
- **MusicBrainz and the Cover Art Archive.** Pressing-accurate and keyless, but
  patchier coverage and a new external image host; Spotify is already
  integrated and also supplies the tracklist and related albums the profile
  shows.
- **Fuzzy matching.** Would find a cover for more records and the wrong cover
  for some; a wrong cover is worse than the user's photo.
- **Asking the user to pick on every scan.** No wrong covers, but an extra step
  for every record.

## Consequences

- Existing records are resolved the next time a page shows them; no backfill
  job is needed. A deployment without discovery simply keeps the photos.
- Choosing a different album by hand is not built: the user can clear a wrong
  match or look again, not point a record at a specific album.
- Official art is shown only for Spotify matches. Covers for records Spotify
  does not carry stay as the user's photo.
