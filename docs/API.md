# API and job contracts

**Type: reference.** See the [documentation index](README.md) for related tasks.

This reference describes the implemented HTTP and job/event surface. Runtime schemas belong in `packages/contracts`; generated OpenAPI should eventually be derived from the same source.

The create-scan, request-upload, complete-upload, submit, scan-status,
confirmation, retry, cancel, batch, scan-list, catalog-search, library
read/update/delete, favorites, and playlist endpoints are implemented.
Identity resolution depends on `AUTH_MODE` (ADR-0013): `development` (the
default) uses a single fixed development identity with no external
provider; `production` verifies a Clerk session and resolves it to the same
internal `users.id` used everywhere else, so user-scoped persistence is
unaffected by which mode is active.

## Conventions

- JSON over HTTPS under `/api/v1` (`API_BASE_PATH` in `@vinylhound/contracts`).
- Authenticated user identity comes from the server session, never a request body.
- Mutating endpoints accept an `Idempotency-Key` header and return the original result on safe replay.
- Error bodies use stable machine codes plus a human-readable message and request ID.
- List endpoints use cursor pagination.
- Timestamps are UTC ISO 8601 strings.

## Versioning and compatibility

Versions are explicit and travel on the wire (ADR-0022). The workspace
`version` fields (`0.1.0` everywhere) are not compatibility identifiers.

- **HTTP** is versioned by path: everything here is `v1`. A second major
  version would be served under a second prefix alongside the first. Within
  `v1`, a request body may gain optional fields and a response body may
  gain fields. The browser reads every response through `parseResponse`
  (the tolerant reader: known fields validated, unknown ones dropped, at
  every depth), so a tab opened before the deploy is unaffected by a response
  addition; the server reads requests strictly, so a request addition is
  refused by a replica still on the previous version during a rolling deploy.
  Removing, renaming or retyping a field, or adding a required request field,
  breaks every client that predates it and is a decision to record, not a
  routine change. Error codes are never reused with a different meaning.
- **Events and jobs** are versioned by topic: `<aggregate>.<action>.v<N>`,
  with the same `N` as a literal inside the payload (`jobVersion` for
  `scan.analyze.v1`). `EVENT_CONTRACTS` registers every topic. Producers
  validate with the strict `producerSchema`; readers of a stored or delivered
  payload use the tolerant `consumerSchema` (`tolerant(producerSchema)`,
  unknown keys stripped at every depth), so a worker still on the previous
  version accepts what a newer web enqueues. A
  field may therefore be added within a version only if it is optional and
  advisory — a previous reader drops it, and the outbox dispatcher forwards
  what it parsed. Anything a consumer must not lose is a new topic version,
  consumed alongside the old one until no producer of the old one can be
  deployed or rolled back to.
- **Fixtures define "compatible".** `packages/contracts/fixtures/` holds
  frozen samples that deployed versions actually sent (see its README).
  `npm test` proves this tree still accepts all of them; `npm run
check:contracts` proves the previous commit's consumers accept this tree's
  event payloads and that no fixture was edited in place, and runs as its own
  CI step. Change a contract, add a fixture.

## Scan endpoints

| Method | Path                                         | Purpose                                       |
| ------ | -------------------------------------------- | --------------------------------------------- |
| GET    | `/scans`                                     | List the user's scans, newest first           |
| POST   | `/scans`                                     | Create a camera/single/batch scan shell       |
| PUT    | `/scans/{scanId}/feedback`                   | Mark or unmark the suggestion as wrong        |
| POST   | `/scans/{scanId}/uploads`                    | Request signed upload instructions            |
| POST   | `/scans/{scanId}/uploads/{imageId}/complete` | Confirm upload and integrity metadata         |
| GET    | `/scans/{scanId}/images/{imageId}/thumbnail` | Get a private, short-lived cover read URL     |
| POST   | `/scans/{scanId}/submit`                     | Validate and enqueue the scan                 |
| GET    | `/scans/{scanId}`                            | Read status, progress, candidates, and errors |
| POST   | `/scans/{scanId}/retry`                      | Create a new attempt for a retryable scan     |
| POST   | `/scans/{scanId}/cancel`                     | Stop an active scan, or dismiss its result    |
| POST   | `/scans/{scanId}/confirm`                    | Confirm/correct and add to the chosen list    |

Photos of several views of one record belong to one scan, not several jobs
(`viewType`, below). Photos of several _different_ records belong to one
**batch** instead: each photo becomes its own independent scan, and the batch
is only a grouping.

`POST /scans` accepts an optional `batchId`; every scan created with the same
`batchId` shares that grouping. `GET /scans` and `GET /scans/{scanId}` both
return the owning `batchId` (`null` for an ungrouped scan) so the client can
link back to batch progress. Batch members use the `batch_upload` ingestion
source, and the server enforces the shared 20-scan batch limit under a batch-row
lock rather than relying on the browser limit.

The `/scan` browser flow is an upload-only capture-session draft: every
selected cover photo creates one independent record draft. Starting the session
creates a batch and adds/submits each draft as an independent `batch_upload`
scan, at most three uploading concurrently, with per-record retry/cancel. The
queue's bookkeeping (batch/scan identity and idempotency keys, never file
bytes) persists to `localStorage` and rehydrates after a refresh; a record
whose image never finished uploading comes back needing its photo reattached.
Selected local files themselves are not durable across a refresh — only the
server-side progress already made is.

An automatic camera upload may additionally declare `crop`: its JPEG size and
SHA-256, source and crop dimensions, normalized four-corner transform,
`perspective-nearest-v1` version, and capture time (ADR-0033). The signed
response then includes `cropUpload`, a second private signed PUT. Completion
validates both byte streams and the geometry before deriving `analysis` and
`thumbnail` from the crop; `analysisSource` in the response identifies the
choice. With no crop, derivatives come from the full original as before.
The source and crop remain linked in one `image_assets` row and are both
removed on account deletion.

An upload may also declare an optional `captureMethod`: `camera_shutter`,
`camera_auto`, or `file_upload` (ADR-0035). Uploads without it (legacy and
multi-view) store null and report as "unknown". Replaying an upload's
idempotency key with a different capture method is a conflict, like any other
changed field. Completion also stores a best-effort 64-bit perceptual hash of
the normalized analysis image; a hashing failure never fails completion.

Each requested upload declares a `viewType` (`front`, `back`, `spine`, `label`,
`barcode`, `runout`, or `other`; defaults to `front` when omitted, preserving
the original single-image request shape). `GET /scans/{scanId}` returns each
image's `viewType` alongside its filename and MIME type. The worker sends every
completed image to the identifier in one request, each paired with its view
label, so the model can combine cover and edition evidence from the same
physical record instead of treating extra photos as separate scans.

`POST /scans/{scanId}/retry` requires `Idempotency-Key` and no request body.
It is valid only for a `failed` or `unresolved` scan and reuses its
already-uploaded, completed images to start a new attempt through the same
outbox/worker path as the original submission (`202` for the new attempt,
`200` for a scan already `queued`/`processing` from an earlier retry).
`needs_review` is not retryable — a scan with a reviewable result is handled
by confirmation or manual correction, not a new attempt.

`POST /scans/{scanId}/cancel` requires `Idempotency-Key` and no request body.
It is valid from `awaiting_upload`, `queued`, or `processing` (stopping an
active scan) and always returns `200` with `{ "status": "canceled" }`,
including on replay of an already-canceled scan. Canceling before the worker
has dispatched the job skips it for good; canceling while an attempt is
already processing does not abort that in-flight provider call — it finishes
and persists a result, but no further attempt is queued afterward. See
ADR-0006.

The same endpoint also dismisses a reviewable result: `identified`,
`needs_review`, `unresolved`, and `failed` are cancelable too, so a user can
discard a scan they do not want to act on without confirming it. It rejects
with `invalid_state` if the scan already has a confirmation (`scan_confirmations`
row) — a saved result cannot be dismissed after the fact. See ADR-0017.

## Batch endpoints

| Method | Path                 | Purpose                                           |
| ------ | -------------------- | ------------------------------------------------- |
| POST   | `/batches`           | Create an empty batch shell                       |
| GET    | `/batches/{batchId}` | Read every member scan's status and top candidate |

`POST /batches` requires `Idempotency-Key` and an empty JSON body (`{}`). The
returned `batchId` is then passed to `POST /scans` for each photo. A batch has
no status of its own — `GET /batches/{batchId}` always recomputes each
member scan's current state from `scans`/`scan_attempts`, so it can never
drift out of sync with `GET /scans/{scanId}` for the same scan. It also
returns a `cost` summary (token totals and estimated USD) aggregated across
every attempt made by the batch's member scans.

## Quota endpoint

| Method | Path     | Purpose                                           |
| ------ | -------- | ------------------------------------------------- |
| GET    | `/quota` | Advisory daily/active-scan/monthly-spend headroom |

`GET /quota` reports the same three signals `POST /scans/{scanId}/submit` and
`POST /scans/{scanId}/retry` enforce transactionally
(`USER_DAILY_ANALYSIS_LIMIT`, `USER_ACTIVE_SCAN_LIMIT`,
`USER_MONTHLY_SPEND_LIMIT_USD`) as `{ used, limit, remaining }` per dimension,
plus `admissible` and, when `false`, `blockedBy` naming which dimension would
block a new scan right now. This read takes no per-user lock — unlike submit
and retry, which serialize behind a `pg_advisory_xact_lock` so concurrent tabs
see a consistent reservation balance — so it can be stale under concurrency in
both directions and must never be treated as a submission guarantee. The
`/scan` capture session polls it before starting/resuming and after a
`quota_exceeded` failure, to show why capture has paused and let the banner
clear once headroom returns, without retrying the failed request in a loop.

`POST /scans` also runs this same unlocked check before creating a genuinely
new scan (not on idempotent replay) and rejects with `quota_exceeded` if it is
already clearly inadmissible, so a session with no realistic chance of being
admitted fails before the client spends time uploading and normalizing an
image. This is advisory, not authoritative: it can both false-pass (a
concurrent request wins the real check) and, more rarely, false-block; submit
and retry remain the sole enforcement point.

## Usage endpoint

| Method | Path     | Purpose                                              |
| ------ | -------- | ---------------------------------------------------- |
| GET    | `/usage` | Account-wide scan/cost summary over a rolling window |

`GET /usage` reports scan counts by outcome and a token/cost summary
(`attemptCount`, `totalInputTokens`, `totalOutputTokens`, `totalTokens`,
`estimatedCostUsd`, `averageDurationMs`) over the trailing 30 days
(`USAGE_SUMMARY_WINDOW_DAYS`). It aggregates every `scan_attempts` row with
recorded token usage for scans owned by the user and created within the
window; a failed attempt that never reached the provider has no token usage
and is excluded from the cost figures but still counted in `outcomes.failed`.
`estimatedCostUsd` uses the same per-model USD/million-token table as the
private eval harness (`packages/domain`'s `MODEL_PRICING_USD`) and is `null`
when no attempt in the window used a priced model.

## Account endpoints

| Method | Path              | Purpose                                     |
| ------ | ----------------- | ------------------------------------------- |
| GET    | `/account/export` | Export all of the user's own data as JSON   |
| DELETE | `/account`        | Permanently delete the account and its data |

`GET /account/export` (ADR-0014) returns every row the requesting user owns:
account, batches, scans, image metadata (not image bytes), attempts,
confirmations, library items (including `favoritedAt` and `rating`), library copies,
playlists, playlist entries, and `albumRatings` (ADR-0038: the user's ratings of
Spotify albums, saved or not), plus each stored image's `objectKey`. It has no side effects and needs no `Idempotency-Key`. An
exported confirmation whose saved record was since removed carries
`libraryItemId: null` and `list: null` (ADR-0018); the decision itself is
still the user's data and is still exported. Each exported image may include
`cropProvenance`, `captureMethod`, and `perceptualHash` (ADR-0035); these are
optional, so exports frozen without them remain valid.

`DELETE /account` (ADR-0014) permanently deletes the account: `users` and
every FK-cascaded row (`scans`, `image_assets`, `scan_attempts`,
`scan_candidates`, `batches`, `library_items`, `library_copies`, `playlists`,
`playlist_entries`), plus the
user's `scan_confirmations` rows deleted explicitly first (they carry a
deliberate `restrict` FK to `releases` that a plain cascade cannot satisfy on
its own). Shared catalog rows (`albums`,
`releases`) are never touched. Each deleted image's `original`/`analysis`/
`crop`/`thumbnail` S3 objects are then deleted best-effort. Like
`DELETE /library/{itemId}`, no `Idempotency-Key` is required — deletion is
naturally idempotent by identity; a repeat call after the account is gone
returns `not_found`.

## Library endpoints

| Method | Path                                                          | Purpose                         |
| ------ | ------------------------------------------------------------- | ------------------------------- |
| GET    | `/library?list={collection,wishlist}&q=&sort=&cursor=&limit=` | Read one page of the list       |
| POST   | `/library`                                                    | Save a release, no scan         |
| GET    | `/library/favorites?q=&sort=&cursor=&limit=`                  | Read one page of favorites      |
| GET    | `/library/spotify-albums?ids=a,b`                             | Which Spotify albums are saved  |
| GET    | `/ratings/spotify-albums?ids=a,b`                             | The caller's album ratings      |
| PUT    | `/ratings/spotify-albums/{albumId}`                           | Rate or clear a Spotify album   |
| GET    | `/library/export?list={collection,wishlist}&q=&sort=`         | Download every match as CSV     |
| PATCH  | `/library/{itemId}`                                           | List, notes, favorite or rating |
| DELETE | `/library/{itemId}`                                           | Remove a list item              |
| POST   | `/library/{itemId}/copies`                                    | Record another owned copy       |
| PATCH  | `/library/{itemId}/copies/{copyId}`                           | Edit one copy's details         |
| DELETE | `/library/{itemId}/copies/{copyId}`                           | Remove one copy                 |
| POST   | `/library/official-matches`                                   | Look up official covers         |
| POST   | `/library/{itemId}/official-match`                            | Look for one record's cover     |
| DELETE | `/library/{itemId}/official-match`                            | Clear a record's official match |

A release now enters the library through two doors. `POST
/scans/{scanId}/confirm` remains the atomic scan-confirmation command.
`POST /library` (`PlaceLibraryReleaseSchema`) saves a release found in
`/discover` with no scan involved: same reviewed-release fields, minus
`selectedCandidateId`. It writes no `scan_confirmations` row and leaves
`confirmedFromScanId` null, because no scan was reviewed and no image history
exists to attribute.

`POST /library` requires no `Idempotency-Key` — it is idempotent by identity,
the same reasoning as `DELETE /library/{itemId}`. The item is upserted on
`(user_id, release_id)`, `collection` outranks `wishlist` on conflict, and a
`collection` placement creates an owned copy only when the item has none yet
(the existing "first owned copy" rule). A repeat call converges on the same
state and returns `200`; the first returns `201`. A user who genuinely owns a
second pressing adds it through per-copy editing, where that intent is
explicit.

`GET /library/spotify-albums?ids=a,b` (1-50 Spotify album IDs;
`SavedSpotifyAlbumsQuerySchema`) answers which of those albums the caller has
already saved, so search results and an album's page offer "remove" instead of
"add". The response is `{ saved: [{ spotifyAlbumId, itemId, list, copyCount }] }`,
one row per saved record: an album with no row is not saved, and one with
several rows has more than one pressing saved. A record counts when its shared
album carries the verified Spotify link (ADR-0037) or was saved from that
Spotify album (`catalog_references`); a record whose owner hid its official
album (ADR-0036) is not reported. It reads only the caller's own rows, never
calls Spotify, and is `no-store`. `itemId` is what `DELETE /library/{itemId}`
takes; `copyCount` lets the caller say what a removal takes with it. A malformed
or oversized `ids` is `400 invalid_query`.

`q` (optional, trimmed, max 200 characters) matches against the displayed
artist or title, case-insensitively, as a substring (`%` and `_` are literal);
`sort` (optional, default `recent`) is `recent` (most recently added/updated
first), `artist`, or `title`. Matching and sorting operate on the same
effective artist/title the response returns — a scan confirmation's
corrected values over the shared album row — evaluated in SQL over the whole
library, so a corrected identification is searchable immediately and a
search sees every saved record (ADR-0012, ADR-0023).

**Pages** (ADR-0023). A list read returns one page of at most `limit`
records (optional, 1–100, default 50) and a `nextCursor`: an opaque string
that continues the same `list`/`q`/`sort` from where the page ended, or
`null` on the last page. Pass it back as `cursor` to read the next page.
Pages are keyset continuations on a total order — `recent` on
`(updated_at, id)` (favorites: `(favorited_at, id)`), `artist` on
`(artist, title, id)`, `title` on `(title, artist, id)`, names compared
lower-cased — so a record added or edited between two requests never
appears twice or displaces one that was already in sequence. A cursor the
server cannot read, or one issued under a different `sort`, is
`400 invalid_cursor`; start again from the first page. All parameters are
validated together with `list` by `LibraryQuerySchema` (favorites:
`FavoritesQuerySchema`, no `list`).

`GET /library/export` accepts the same `list`/`q`/`sort` parameters and
returns `text/csv` with a `content-disposition: attachment` header
(`{list}.csv`) instead of JSON. It streams **every** matching record in the
requested order, following the same pages the list read would, not only the
first page; `cursor` and `limit` are ignored. Columns: `artist`, `title`,
`releaseYear`, `label`, `format`, `country`, `list`, `notes`, `copyCount`,
`rating` (ADR-0038; appended last, the rating the record shows, empty when unrated).
It does not include per-copy detail or catalog references.

`PATCH /library/{itemId}` accepts `{ list?, notes?, favorite?, rating? }` (at least
one field required) and does not touch copies. Moving a wishlist item to `collection`
creates one blank copy if the item has none yet, matching confirmation's "first
owned copy" rule. Moving a `collection` item to `wishlist` is rejected with
`invalid_state` while it still has any copies, so a copy is never silently
orphaned. Per-copy condition/location/notes/acquisition-date editing is not
part of this endpoint (ADR-0010, ADR-0011); it has its own sub-resource,
below.

**Copies** (ADR-0010, ADR-0024). A copy is one physical pressing the user
owns; the list is the user's statement of intent and the copies are its
inventory. Every way into the collection records the first copy — a
collection confirmation, a collection placement, a wishlist-to-collection
move — and a repeated scan of the same release records another.

- `POST /library/{itemId}/copies` (`CreateLibraryCopySchema`: optional
  `mediaCondition`, `sleeveCondition`, `location`, `notes`, `acquiredAt`,
  each defaulting to `null`, so `{}` records a blank copy) adds a copy to a
  collection record: a second pressing, or a copy again after the last one
  was removed. It **requires `Idempotency-Key`**, because a copy has no
  natural identity to converge on — two blank copies of one record are
  legitimately distinct. The first use of a key returns the copy with `201`;
  the same key with the same body returns that copy with `200`; the same key
  with a different body, or for a different record, is `409 conflict`. A
  wishlist record is `409 invalid_state` (move it to the collection, which
  records the first copy). A record holds at most 100 copies
  (`MAX_LIBRARY_COPIES_PER_ITEM`, the bound on every `copies` array a list
  response embeds); the 101st through this endpoint is
  `409 library_copy_limit`.
- `PATCH /library/{itemId}/copies/{copyId}` (`UpdateLibraryCopySchema`, at
  least one field; `null` clears a field) edits one copy and returns it
  (`LibraryCopySchema`). Idempotent by identity: the same body twice leaves
  the same state. No `Idempotency-Key` is needed.
- `DELETE /library/{itemId}/copies/{copyId}` removes one copy and returns
  `{ id }`; a repeat is `404 not_found`, like removing a record twice.

**The last-copy rule.** Any copy can be removed, the last one included, and
removing it never changes the record's list. A collection record whose last
copy was removed stays in the collection with `copyCount: 0` and `copies:
[]` until the user moves it to the wishlist (now possible, since ADR-0011's
"remove the copies first" condition is met with nothing to orphan) or
removes it. Clearing inventory is not the decision to stop owning the
release; that decision stays an explicit, separate step. The state is
reachable only this way, since every entry into the collection records a
copy, and the detail page names it and offers "Add a copy".

Every copy command resolves `{ userId, itemId, copyId }` together: a copy
belonging to another user, or to a different record of the same user, is
`404 not_found` with nothing changed, and the parent record is row-locked
for the command. Each command also moves the record's `updatedAt`, so the
`recent` sort surfaces a record whose inventory changed.

**Audit history survives copy removal.** `scan_confirmations.copy_id` is a
nullable `on delete set null` reference (migration 010): removing the copy a
confirmation recorded clears that pointer while the scan, the release, the
`reviewed_release` snapshot and `confirmed_at` stay; the scan still reads as
confirmed into the record (`libraryItem.copy` becomes `null` in
`GET /scans/{scanId}`). Removing the record itself is ADR-0018, below.

`DELETE /library/{itemId}` removes the item and cascades its copies. Any
`scan_confirmations` row that pointed at it keeps every audit field while its
`library_item_id` clears itself (ADR-0018, migration 012), so the decision
survives and the originating scan reads as unconfirmed and reviewable again —
the same record can be saved from it a second time. This supersedes ADR-0011's
rejection of items with confirmation history, which in practice made nearly
every real item permanently undeletable.

Collection responses include `copyCount` and `copies`; each copy has optional
media/sleeve condition, storage location, notes, and acquisition date. Wishlist
items always contain zero copies; a collection item contains zero only after
its last copy was removed (the last-copy rule above). Every item also carries `coverImage`
(`{ scanId, imageId }` or `null`) identifying the first completed image of the
scan it was confirmed from, which the client exchanges for a short-lived read
URL through `GET /scans/{scanId}/images/{imageId}/thumbnail`, and
`favoritedAt` (`null` unless the user marked the record a favorite).

**Favorites** (ADR-0021) are an attribute of the saved record, not a third
list: a record in either list can be one. `PATCH /library/{itemId}` with
`{ favorite: true }` marks it and `{ favorite: false }` clears it; both are
idempotent by identity — re-favoriting keeps the original `favoritedAt`, and
clearing an unfavorited record is a no-op. `GET /library/favorites` returns
favorites from both lists as the same `LibraryItemResult` shape, most
recently favorited first under `sort=recent`, with the same `q`/`sort`/
`cursor`/`limit` handling as `GET /library` and no `list` parameter.
Removing a record removes its favorite with it; nothing can be favorited
that is not saved.

**Ratings** (ADR-0038) are the user's own 1 to 5 stars on an album, one per album
however many pressings are saved, and the album need not be saved. They are keyed
by Spotify album ID and stored in `core.album_ratings`.

- `PUT /ratings/spotify-albums/{albumId}` with `{ rating: 4 }` rates and
  `{ rating: null }` clears, saved or not; it answers
  `{ spotifyAlbumId, rating }`. It is idempotent by value: re-sending the stored
  rating changes nothing about the result, and clearing an unrated album is a
  no-op. It never calls Spotify, so an ID Spotify does not know is accepted (and
  displayed nowhere). `albumId` must be a 22-character Spotify ID
  (`400 invalid_identifier`); a value outside 1 to 5, a non-integer, a string or a
  missing `rating` is `400 invalid_request`. A user may rate up to 10,000 albums;
  the next new one is `409 album_rating_limit` (changing or clearing a held
  rating is never refused).
- `GET /ratings/spotify-albums?ids=a,b` (1-50 IDs; `400 invalid_query` otherwise)
  answers `{ ratings: [{ spotifyAlbumId, rating }] }` with only the rated albums,
  so a page of results fetches every card's stars at once.
- Every library item carries `rating` (an integer from 1 to 5, or `null` when
  unrated; plain optional in the schema so earlier samples still parse, always
  sent by the server). For a record on a linked, unhidden Spotify album it is
  that album's rating; for a custom entry, or one whose owner hid the official
  album, it is the rating kept on the record itself. `PATCH /library/{itemId}`
  with `{ rating: 4 | null }` writes whichever of the two applies (the album's,
  for a linked record), omitting the field leaves it alone, and the same
  validation and idempotence apply. Like any edit it updates the record's
  `updatedAt`; another user's or an unknown `itemId` is `404`.
- A record saved from Discover reads the album's rating once the album's Spotify
  link is verified, which the official-match pass normally does the first time
  the record is listed.

A rating is private to its owner through this API: these endpoints read only the
caller's own rows. Discover, a server-rendered page, also shows anonymous
per-album averages (ADR-0039): an average and rater count, only for albums with at
least five raters and with no user identifiers. No endpoint returns them.
Removing a record keeps the album's rating; deleting the account
removes every rating. A request carrying `rating` to the new endpoints is
rejected by a replica still on the version before it, which matters only during
a rolling deploy.

**Official artwork** (ADR-0036, shared by ADR-0037). The Spotify link belongs to
the shared album, not the item. Every item carries `albumId` (the shared album
row) and `officialAlbumId` (the verified Spotify album ID, or `null` for a
custom entry or when the user hid the link). `officialMatch`
(`{ provider: "spotify", albumId, coverUrl, sourceUrl, matchedAt }` or `null`)
is read from a short-lived cache shared by every user, never stored, so it is
`null` while the cache is cold or Spotify is unreachable even when
`officialAlbumId` is set; `matchedAt` is when the cache entry was filled.
`officialMatchCheckedAt` means "nothing more to ask": set when the user hid the
link, when someone's lookup recently found nothing for the album, or when the
cover is present, and `null` when a lookup is due. Clients show
`officialMatch.coverUrl` when present and fall back to `coverImage`. All four
fields are optional on the wire so responses from before they existed still
parse. Page renders read the cache only; `POST /library/official-matches`
fills it.

`POST /library/official-matches` takes `{ itemIds }` (1-12 records) and looks
up the official album for the ones the caller owns whose album has no link and
no recent lookup, plus cold covers of linked albums, a few at a time. A lookup
links the album for every user, so a second user saving the same album makes no
provider search. The response is `{ items, discoveryAvailable }`: the records
it looked at, as they now read. A deployment with no discovery provider
answers `200` with `discoveryAvailable: false` and checks nothing. A provider
failure leaves the record unchecked and ends the request early; it is not an
error to the caller. Repeating the request is harmless.

`POST /library/{itemId}/official-match` runs the lookup now, regardless of what
was decided before (including a recent "found nothing"), and returns the item
(`503` without discovery, `502 official_match_unavailable` when the provider
fails). `DELETE` on the same path hides the official album from that user's
record only, and `POST` brings it back; the shared link is untouched.
Neither the lookup nor a clear changes `updatedAt`, so the `recent` order is
unaffected. No request body carries a cover URL: the server writes it from the
provider's own response.

## Playlist endpoints

| Method | Path                                        | Purpose                              |
| ------ | ------------------------------------------- | ------------------------------------ |
| GET    | `/playlists`                                | List the user's playlists            |
| POST   | `/playlists`                                | Create a playlist (or open by name)  |
| GET    | `/playlists/{playlistId}`                   | Read a playlist with ordered entries |
| PATCH  | `/playlists/{playlistId}`                   | Rename and/or reorder                |
| DELETE | `/playlists/{playlistId}`                   | Delete the playlist, not its records |
| POST   | `/playlists/{playlistId}/entries`           | Append one saved record              |
| DELETE | `/playlists/{playlistId}/entries/{entryId}` | Remove one entry                     |

A playlist is a user-owned, ordered list of **saved** release references
(ADR-0021): every entry points at one of the user's own library items, never
at a bare release or a catalog/discovery result, so `POST
/playlists/{playlistId}/entries` takes only `{ libraryItemId }`. Playlists
organize music; there is no playback, whichever discovery provider is
configured. All endpoints require an authenticated user, and anything the
user does not own — a playlist, an entry, or a saved record named in a
request — answers `404 not_found`.

`POST /playlists` (`{ name }`, 1–100 characters, trimmed) is idempotent by
identity like `POST /library`: names are unique per user after normalization
(case folded, whitespace collapsed, punctuation kept), so creating a name that
already exists returns that playlist with `200` instead of a second one;
`201` means it was created. Up to 100 playlists per user
(`409 playlist_limit`).

`GET /playlists/{playlistId}` returns `{ playlist }`: `id`, `name`,
timestamps, and `entries` in order, each `{ id, position, addedAt, item }`
where `item` is the full `LibraryItemResult`. `position` is unique and
ascending but not guaranteed contiguous — removing a saved record from the
library removes its entries without renumbering the rest — so treat it as an
ordering key rather than a 1-based index.

`PATCH /playlists/{playlistId}` accepts `{ name?, entryIds? }` (at least one).
Renaming onto another playlist's name is `409 conflict`. `entryIds` is the
complete new order and must name every current entry exactly once: a repeated
id is `400`, and an order that omits an entry or names one the playlist no
longer holds is `409 conflict`, applied not at all rather than partially, so
a device holding a stale view cannot silently drop what another device just
added. A reorder renumbers positions from 1. Replaying the same order or the
same name converges.

`POST /playlists/{playlistId}/entries` appends the record after the current
maximum position and returns the whole playlist (`201`). A playlist holds each
saved release at most once, so adding one already present returns the
unchanged playlist with `200`. Up to 500 entries per playlist
(`409 playlist_entry_limit`); converging on an existing entry is still allowed
at the limit.

`DELETE /playlists/{playlistId}` removes the playlist and its entries and
never the saved records; `DELETE /playlists/{playlistId}/entries/{entryId}`
removes one entry and leaves a gap. Neither needs an `Idempotency-Key`; a
repeat is `404`.

## Catalog endpoints

| Method | Path                                              | Purpose                                     |
| ------ | ------------------------------------------------- | ------------------------------------------- |
| GET    | `/catalog/releases?artist={artist}&title={title}` | Search reviewable vinyl candidates          |
| GET    | `/catalog/releases/{releaseId}`                   | Fetch one pressing's full detail and tracks |

Both require an authenticated user but are otherwise independent of any scan —
the scan review screen's "Search MusicBrainz" step and the standalone
`/discover` page both call the search endpoint directly. The server-side
MusicBrainz adapter adds `format:vinyl` to search queries, sends a meaningful
User-Agent, serializes every request (search and detail) at one per second
through a shared limiter, retries transient 429/503 responses, and caches
normalized results for 24 hours. A detail lookup for an unknown release ID
returns `404 catalog_not_found`.

Search results include release-group/release MBIDs, source/fetch provenance,
date, country, labels, barcode, formats, packaging, status, and provider
score. A release detail response additionally includes `releaseGroupTitle`
(the album concept's own title, which can diverge from this pressing's title)
and its track listing — `reference.releaseGroupId` identifies the album
concept shared by every pressing, while `reference.releaseId` identifies this
specific pressing; a cover or title match never by itself proves which
pressing is on hand. The scan review screen only persists a reference after
the user selects a result.

## Discovery endpoints

| Method | Path                                | Purpose                              |
| ------ | ----------------------------------- | ------------------------------------ |
| GET    | `/discovery/search?q=&type=&limit=` | Free-text artist/album/track search  |
| GET    | `/discovery/artists/{artistId}`     | Artist detail and discography        |
| GET    | `/discovery/albums/{albumId}`       | Album detail with full track listing |

Discovery is Spotify-backed and separate from the catalog endpoints above by
design (ADR-0019): the catalog answers "which pressing is this?" and feeds scan
review; discovery answers "what music exists?" and feeds browsing. `type` is
`all` (default), `artist`, `album`, or `track`; `limit` is 1-50, default 10.
All three require an authenticated user.

Results carry Spotify IDs (22 base-62 characters, never MBIDs), cover and
artist image URLs, and `externalUrl` back to Spotify. An album detail adds
`label`, the UPC/EAN as `barcode`, `genres`, and the track listing. Fields a
pressing needs but Spotify has no equivalent for — catalog number, country,
format, packaging, release status — are absent rather than guessed.

Albums in search results and discographies carry an optional `genres`. Spotify
leaves an album's own genres empty, so these are its artist's, and an album
detail's `genres` falls back to them too. An empty list means none are listed; an
absent one means the lookup failed, which never fails the request.

The adapter mints and caches a client-credentials token (refreshed a minute
before expiry, and once more if a cached token is rejected mid-request),
caches normalized responses in a bounded in-process cache shared by every
user (search and artists for an hour, albums for 6 hours, a 404 for 5
minutes; concurrent identical requests share one upstream call; nothing is
served stale; ADR-0037), and collapses an artist's repeated
per-market albums into one discography entry. Errors map to
`discovery_rate_limit` (429), `discovery_not_found` (404),
`discovery_not_configured` (503), and `discovery_provider_unavailable` /
`discovery_invalid_response` (502). A non-ok Spotify response carries its own
explanation through to the message (JSON `error.message`,
`error_description`, or raw text, capped at 300 characters), and other
failures include the upstream status. A timeout, a dropped connection or a 5xx
from Spotify is retried up to twice (250 ms, then 500 ms) before it becomes a
`502`, because these are usually over in a moment and otherwise surfaced as a
failed click on an album the reader had just opened; a 429, a 4xx and rejected
credentials are never retried. **401 and 403 both map to
`discovery_not_configured`**: a 403 here means the Spotify account that owns
the app has no active Premium subscription, which is a deployment problem
rather than a bad request, and the client is told exactly that.

**Discovery is optional per deployment.** With `SPOTIFY_CLIENT_ID` and
`SPOTIFY_CLIENT_SECRET` unset, all three routes answer `503
discovery_not_configured` and `/discover` explains that the feature is not set
up. Scanning, review, confirmation and the library are unaffected.

The discovery service also answers `GET /internal/v1/discovery/albums?ids=a,b&maxFetches=n`
(1-100 IDs, `maxFetches` 0-40, default 20; `includeGenres=true` adds each album's `genres`) with `{ albums, pendingIds, missingIds }`:
summaries without track listings for cache hits plus up to `maxFetches`
fresh fetches (batched 20 per Spotify call), `pendingIds` it chose not to fetch
or could not because of rate limiting, and `missingIds` Spotify does not know.
It is internal (signed caller token) and exists so a grid of saved records never
makes one request per record; it is not a browser endpoint.

Saving a discovered album uses `POST /library`. Its catalog reference carries
`provider: "spotify"` and `releaseId: null` — Spotify identifies an album
concept, never a pressing — so such a record takes its release identity from
the reviewed attributes rather than from the provider reference.

## Queue contract

The first job is `scan.analyze.v1`, defined by `AnalyzeScanJobSchema` and
registered as `ANALYZE_SCAN_JOB_CONTRACT` (see "Versioning and
compatibility" above for the producer/consumer split and what a version
promises). Payloads contain IDs, not image bytes or URLs. The worker retrieves authoritative rows and sends request-scoped Base64 image data at execution time; image bytes and data URLs are never persisted or logged.

Job IDs should be deterministic per scan attempt. Redelivery checks the attempt state before spending provider tokens.

`POST /scans/{scanId}/submit` requires `Idempotency-Key` and no request body. It
returns `202` for the first successful submission and `200` for a replay:

```json
{
  "scanId": "00000000-0000-4000-8000-000000000000",
  "status": "queued",
  "attemptNumber": 1,
  "jobId": "scan-00000000-0000-4000-8000-000000000000-attempt-1"
}
```

Submission requires at least one image and requires every registered upload to
be complete. The transaction changes the scan state and writes the outbox row;
the web request does not depend on the configured queue transport being
available.

`GET /scans/{scanId}` is the polling endpoint. It returns the current scan state,
latest delivery attempt, safe failure information, review reasons, token usage,
and ranked candidates. It never returns object keys, image bytes, the OpenAI key,
or the provider's raw response.

Provider deliveries are append-only audit rows. Transient timeout, rate-limit,
and provider-availability failures return the scan to `queued` for queue redelivery.
Refusal, invalid-image, schema, and unknown failures become visible `failed`
states. A succeeded logical attempt is skipped on redelivery before another
provider call is made. If the scan was canceled before the worker picked up
the job, the worker skips analysis entirely and makes no provider call.

`POST /scans/{scanId}/confirm` requires `Idempotency-Key` and accepts the
selected candidate ID (or `null` for a manual identification), reviewed release
fields, `collection` or `wishlist`, and optional notes. It is valid only for an
`identified`, `needs_review`, or `unresolved` scan with a successful attempt.
The selected candidate, when present, must belong to the latest successful
attempt.

Confirmation is atomic: it records the human decision, creates or reuses the
normalized album/release, stores optional namespaced catalog references, and
creates or updates the library item in one transaction. A collection request
also creates one physical copy (even when all copy fields are blank); a wishlist
request creates none. Repeated scans of the same catalog release reuse the
library item but create distinct copies. Adding an owned release converts an
existing wishlist item; requesting a wishlist entry never downgrades an owned
item. `GET /scans/{scanId}` returns the stored confirmation so a refresh or lost
response can recover safely.

## Upload constraints (initial defaults)

- Accept JPEG, PNG, WebP, and non-animated GIF at the public contract, then decode and normalize accepted assets server-side.
- Limit each scan to 12 images and enforce per-file/request limits below provider limits.
- Record a SHA-256 checksum and reject a declared MIME type that disagrees with decoded content.
- Derive an analysis copy and a thumbnail synchronously at upload completion; retain the original according to the configured policy.

Exact product limits should be centralized configuration and returned by the create-scan response so clients do not hard-code them.

Upload completion reads the stored object server-side and verifies its actual byte
length, SHA-256 digest, signed `Content-Type`, binary signature, decoded dimensions,
decoder validity, and frame count. Invalid or animated objects are rejected and
removed from object storage.

Once validated, the source bytes (or the separately validated crop bytes for
automatic capture) are resized into a bounded analysis
copy (JPEG, long edge capped at 2048px) and a UI thumbnail (JPEG, long edge
capped at 400px), stored alongside the original under sibling object keys
(`.../analysis`, `.../thumbnail`). Scan analysis reads the analysis copy, not
the original, so per-request payload size and OpenAI token cost no longer
scale with the phone camera's native resolution (ADR-0007). The
`CompleteImageUploadResponse` retains source `width`/`height` and adds
`analysisSource` to identify the derivative input.

Images completed before migration 009 have no derived-object metadata. Retry
and redelivery fall back to their validated original object so historical scans
remain analyzable; all newly completed images use the bounded analysis copy.
The thumbnail endpoint verifies scan ownership and responds with a 60-second
signed URL. It uses the original only for those historical images and sends
`Cache-Control: private, no-store`; signed object URLs are never persisted.

The web client derives the declared MIME type from the file's magic bytes rather
than the browser's extension-based `File.type`, so a misnamed file uploads under
its actual format instead of failing server validation, and unsupported formats
such as HEIC are rejected before any upload begins. Server-side validation remains
authoritative.
