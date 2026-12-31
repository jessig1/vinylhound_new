# Product definition

**Type: reference.** See the [documentation index](README.md) for related tasks.

## Problem

Record collectors often encounter an album away from a desktop catalog. Typing small or stylized cover text is slow, and front-cover recognition does not always reveal the exact edition. VinylHound should make capture effortless while remaining honest about uncertainty.

## Primary user

The initial user is a collector using a phone at home, in a record store, or at a sale. The architecture should support multiple accounts later without making the personal version cumbersome.

## MVP scope

- Capture a cover with a phone camera.
- Upload one image, several views of one record, or a batch of records.
- Identify likely artist and album title with AI-generated evidence and confidence.
- Show a review screen where the user can select, edit, retry, or mark unresolved.
- Add a confirmed release to either collection or wishlist.
- Browse, search, move, and remove library items.
- Retain scan status and enough metadata to debug failures and evaluate model changes.

## Explicit non-goals for MVP

- Valuation, marketplace sales, or inventory accounting.
- Automatic claim of an exact pressing from a front cover alone.
- Public social profiles or shared collections.
- Offline AI analysis.
- Training or fine-tuning a model before prompt/model baselines are evaluated.

## Key user stories and acceptance criteria

### Capture one album

As a collector, I can take or choose a photo, see upload progress, and receive a result without keeping the page open. The scan survives refreshes and exposes queued, processing, review, resolved, or failed states.

### Capture several views

As a collector, I can group front, back, spine, and label images into one scan. All images are analyzed as one evidence set, and the app explains which details support the proposed match.

### Batch upload

As a collector, I can select multiple images, group them into album scans, and see independent progress and retry controls. One failed item does not fail the entire batch.

### Confirm and organize

As a collector, I can correct artist/title details before adding the release to collection or wishlist. Repeating the same confirmation request does not create duplicates.

On the dashboard, the row and **View details** link under **Latest scans**
open the saved record directly. A scan without a saved record opens its scan
result page so the collector can check its status or review the match.

Those rows and every row in the scan history (**Scans**) also let the collector
add the match to the collection or wishlist, or dismiss it, without opening the
scan. On a phone the three actions sit on one line as **Collection**,
**Wishlist** and **Dismiss**. A scan dismissed in the history stays in place,
marked "Dismissed", until the page is next opened, so the list does not move
under the finger. Dismissing cannot be undone.

A collector can also add an album without scanning it. Search suggestions on the
dashboard, the album cards on **Discover**, every release on an artist's
discography page, and an album's own page each offer **Collection** and
**Wishlist**; clicking an album opens its details. An album's back link returns
to where it was opened from — the search results, the artist's discography, or
the dashboard — and backs out one step at a time (search, artist, album). The
origin travels in the address as `?from=`, so it survives a reload or a shared
link, and only known in-app pages are followed. An album
the collector already has shows where it is instead, with **Remove** (after a
confirmation that names the copies it takes with it). A wishlist album can be
moved to the collection; moving an owned album back to the wishlist stays on the
record's own page, behind removing its copies. An album saved under several
pressings points to those records rather than removing one by guess.

A collector can rate an album from 1 to 5 stars and clear the rating again:
straight from its card on the collection or wishlist grid, from the record's own
page or the shared album page, and from Discover (search results, an artist's
albums and an album's page) without saving the album first. There is one rating
per album, so every pressing of it and every page show the same stars. The
rating is the collector's alone: no one else sees which albums they rated or
what they gave them. It stays when a record is removed, so saving the album
again finds it, and goes only with the account. The dashboard's search
suggestions do not offer rating yet, and the grids cannot yet sort or filter by
rating.

**Discover**, before a search, recommends albums and keeps ratings one click away.
"Recommended for you" shows six albums, with more albums and artists behind "Show
more"; each album's "Why this?" says what led to it. "Your ratings" and "Community
favorites" are single lines that open for the detail: how the collector's stars are
spread, the genres and albums they rate highest, and the albums everyone rates
highest. Typing a search replaces all of it with results.

Recommendations weigh the collector's own ratings, the albums they saved, the genres
those share, and community averages. They leave out anything already rated or saved,
other editions of it, and artists the collector rates poorly. They need Spotify; the
ratings show without it. Community figures are anonymous: an album's average and
number of ratings appear only once at least five people have rated it. Each person's
ratings count toward them without a name, and there is no way to opt out yet.

Albums show their genres on Discover and on their own page. Spotify lists genres for
artists and not for albums, so an album shows its artist's. See
[ADR-0039](decisions/0039-community-album-ratings.md).

## Product success signals

- Confirmation rate without edits for the representative eval set.
- Review/correction rate segmented by image quality and view type.
- Time from upload completion to a reviewable result.
- Cost and token usage per successfully confirmed scan.
- Batch completion and retry success rates.

## Open product questions

- Should one physical copy be modeled separately from the canonical release from day one?
- Which external music catalog should enrich and de-duplicate confirmed candidates?
- How long should original photos be retained after confirmation?
- Which fields matter most for personal collection tracking: condition, purchase price, location, or notes?
