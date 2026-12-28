# Data architecture

**Type: reference. Status: current ownership and logical relationships.**
PostgreSQL owns canonical rows. Album (work), release (edition when known), and
physical copy remain distinct. See [domain invariants](../DOMAIN.md).

## Current entity relationships

```mermaid
erDiagram
  BATCHES o|--o{ SCANS : groups
  SCANS ||--o{ IMAGE_ASSETS : contains
  SCANS ||--o{ SCAN_ATTEMPTS : records
  SCAN_ATTEMPTS ||--o{ SCAN_CANDIDATES : returns
  SCANS ||--o| SCAN_CONFIRMATIONS : confirms
  SCAN_CANDIDATES o|--o| SCAN_CONFIRMATIONS : selected
  USERS ||--o{ LIBRARY_ITEMS : owns
  ALBUMS ||--o{ RELEASES : has
  RELEASES ||--o{ LIBRARY_ITEMS : appears_in
  ALBUMS ||--o{ CATALOG_REFERENCES : identified_by
  RELEASES ||--o{ CATALOG_REFERENCES : identified_by
  LIBRARY_ITEMS ||--o{ LIBRARY_COPIES : owns
  USERS ||--o{ PLAYLISTS : owns
  PLAYLISTS ||--o{ PLAYLIST_ENTRIES : orders
  LIBRARY_ITEMS ||--o{ PLAYLIST_ENTRIES : included_in
```

This is a logical subset, not a migration specification. Scan and core share one
PostgreSQL deployment but use different schemas and least-privilege runtime roles.
The diagram omits cross-schema relationships because those are soft audit
references, not database foreign keys. See
[the source schema](../../packages/database/src/schema.ts) and migrations for details.

| Owner | Tables/concepts                                                                                             | Cross-boundary rule                                                                                   |
| ----- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Scan  | Batches, scans, images, attempts, candidates, confirmations, outbox, account-deletion tombstones            | User/catalog/library IDs are soft references; enforce ownership/liveness in application paths         |
| Core  | Users, albums, releases, catalog references, library items/copies, playlists/entries, confirmation receipts | Originating scan IDs are audit references; library queries use the stored reviewed-release projection |

## Important invariants

- Scan state and its outbox message commit together. Publication failure leaves
  retryable durable state.
- Confirmation follows scan acceptance → core application → scan completion.
  Core atomically resolves catalog/library changes, records the dedupe receipt,
  and prepares the completion event. A replay does not create another copy.
- Library uniqueness is `(user_id, release_id)`. Collection confirmations create
  copies beneath that relationship; wishlist confirmation creates no copy.
- Account deletion blocks new confirmations, drains pending work, then performs
  ordered cleanup across the two owners (ADR-0029/0030).
- Provider output and user corrections remain auditable. AI confidence does not
  establish an edition or an ownership fact.

## Shared official albums

`core.albums` is global, so it is where records meet (ADR-0037). `spotify_album_id`
links an album to the Spotify album a server-side lookup verified; `official_checked_at`
shares a "looked, nothing found" answer for 30 days. Both are read by every
user whose `library_items` sit on the album. The per-user part is only
`library_items.official_unlinked_at`. Spotify content (cover, tracklist, label)
is not stored: the discovery layer's bounded cache serves it by ID, so there
is no persistent copy and nothing to migrate if the provider changes. The older
`library_items.official_match` columns (migration 027) are unused after
migration 028 and are dropped by a later one.

## Storage model

Private image objects include the retained original, a bounded analysis JPEG,
and a thumbnail used by the UI. Automatic captures can also retain a linked crop
with corners, dimensions, checksums, capture time, and transform version
([ADR-0033](../decisions/0033-audited-analysis-crops.md)). Manual/file/legacy and
multi-view scans follow their source-image analysis policy.

The database stores opaque object keys and integrity/provenance metadata, never
public URLs. Account deletion and abandoned-upload cleanup attempt object
removal; failures are best-effort and logged. Do not claim row deletion alone
removes objects. See [cleanup operations](../operations/monitoring.md#abandoned-uploads)
and [retention policy](../SECURITY.md#retention-and-deletion).

## Current catalog enrichment

MusicBrainz identifiers enrich internal UUID-based records after review; source
and fetch provenance are retained. Spotify discovery remains separate from the
canonical catalog. A cover or release-group match can identify artist/title
without proving pressing details.

Image capture method and a perceptual hash are stored for outcome analysis.
Confirmations and wrong-album marks drive the accuracy view (ADR-0035). This
does not implement cross-user recognition reuse or a shared training dataset.

## Proposed post-release scan-recognition catalog

Shared fingerprint matching, non-album classification, and embeddings remain
options requiring private evaluation, privacy/poisoning controls, and an accepted
ADR before implementation. See [the evolution plan](05-evolution-plan.md).
