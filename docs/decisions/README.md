# Architecture decision records

**Type: decision index.** Accepted decisions govern design; historical context
is not a current deployment inventory. See [architecture](../ARCHITECTURE.md)
for implemented behavior and [operations](../OPERATIONS.md) for procedures.

ADRs capture decisions that are expensive to reverse or easy to forget. Use the next number, state the context and options, record the decision and consequences, and mark superseded records rather than rewriting history.

- [ADR-0001: Modular monolith with asynchronous worker](0001-modular-monolith.md)
- [ADR-0002: AI output is structured, auditable, and reviewable](0002-ai-identification.md)
- [ADR-0003: Drizzle for PostgreSQL access and SQL-first migrations](0003-postgresql-access-and-migrations.md)
- [ADR-0004: Transactional outbox with BullMQ](0004-transactional-outbox-and-bullmq.md)
- [ADR-0005: Atomic scan confirmation and list placement](0005-atomic-scan-confirmation.md)
- [ADR-0006: Batches group independent scans; cancellation does not interrupt in-flight work](0006-batches-as-independent-scans.md)
- [ADR-0007: Normalize images at upload completion, not at analysis time](0007-image-normalization-pipeline.md)
- [ADR-0008: Aggregate provider cost/token usage from stored attempts, in application code](0008-usage-and-cost-aggregation.md)
- [ADR-0009: MusicBrainz is the primary canonical catalog](0009-musicbrainz-primary-catalog.md)
- [ADR-0010: Library relationships and physical copies are separate](0010-library-items-and-physical-copies.md)
- [ADR-0011: Direct library management stays list/notes only; confirmed items cannot be hard-deleted](0011-direct-library-management.md)
- [ADR-0012: Library search/sort/export match the displayed release, not the stored album row](0012-library-search-filter-export.md)
- [ADR-0013: Clerk provides production authentication](0013-clerk-authentication.md)
- [ADR-0014: Account export is metadata-only JSON; account deletion is an ordered hard delete](0014-account-export-and-deletion.md); deletion mechanism amended by ADR-0029/0030
- [ADR-0015: Run production-shaped AWS environments just in time](0015-jit-aws-platform.md)
- [ADR-0016: Use tiered AWS runtimes with SQS as the cloud queue](0016-tiered-aws-runtime-and-sqs.md)
- [ADR-0017: Dismissing a scan result reuses `cancelScan`; the dashboard acts on scans directly](0017-dismiss-scan-results.md)
- [ADR-0018: A saved record can always be removed; its confirmation row survives without it](0018-removable-library-items.md)
- [ADR-0019: Spotify is the discovery provider; MusicBrainz stays the catalog provider](0019-spotify-discovery-provider.md)
- [ADR-0020: Relative imports name `.ts`; the web app builds with Turbopack](0020-typescript-import-specifiers-and-turbopack.md)
- [ADR-0021: Favorites are an attribute of a saved record; playlists order saved records](0021-favorites-and-playlists.md)
- [ADR-0022: Contract versions travel on the wire; compatibility is proved by frozen fixtures](0022-contract-versioning-and-compatibility.md)
- [ADR-0023: Library reads search, sort and page in SQL over the effective release, continued by keyset cursors](0023-full-library-search-and-keyset-pagination.md)
- [ADR-0024: Copies are inventory, the list is intent; removing the last copy keeps the record owned, and copies can be added by key](0024-last-copy-rules-and-copy-additions.md)
- [ADR-0025: Extract discovery as the first service boundary](0025-extract-discovery-first.md)
- [ADR-0026: Discovery keeps a single replica; the coordination substrate stays in-process](0026-discovery-coordination-substrate.md)
- [ADR-0027: Scan and core own separate PostgreSQL schemas in one deployment](0027-scan-core-schema-ownership.md)
- [ADR-0028: Scan confirmation is a three-hop async pipeline, not one transaction](0028-async-scan-confirmation.md)
- [ADR-0029: Account deletion is a durable drain-then-delete workflow; the release_id `restrict` FKs become `set null`](0029-durable-account-deletion-and-release-id-policy.md)
- [ADR-0030: Scan and core become physically separate Postgres schemas and roles; the writer switch drops the remaining cross-schema FKs](0030-scan-core-physical-split.md)
- [ADR-0031: Split platform delivery into a dedicated repository](0031-platform-delivery-repository-split.md)
- [ADR-0032: Cover candidate capture is local and experimental](0032-experimental-cover-candidate-capture.md)
- [ADR-0033: Audited analysis crops for automatic captures](0033-audited-analysis-crops.md)
- [ADR-0034: Manual-first camera capture; stop tuning geometric detection](0034-manual-first-capture-and-detector-resequencing.md)
- [ADR-0035: Scan outcome signals and accuracy views](0035-scan-outcome-signals.md)
- [ADR-0036: Official album artwork for saved records; the user's photos stay on the record's profile](0036-official-album-artwork.md)
