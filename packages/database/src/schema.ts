import { sql } from "drizzle-orm";
import type {
  CaptureMethod,
  CropProvenance,
  OfficialMatch,
} from "@vinylhound/contracts";
import {
  bigint,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const ingestionSourceEnum = pgEnum("ingestion_source", [
  "camera",
  "single_upload",
  "batch_upload",
]);

export const scanStatusEnum = pgEnum("scan_status", [
  "awaiting_upload",
  "queued",
  "processing",
  "identified",
  "needs_review",
  "unresolved",
  "failed",
  "canceled",
]);

export const imageMimeTypeEnum = pgEnum("image_mime_type", [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export const imageViewTypeEnum = pgEnum("image_view_type", [
  "front",
  "back",
  "spine",
  "label",
  "barcode",
  "runout",
  "other",
]);

export const scanAttemptStatusEnum = pgEnum("scan_attempt_status", [
  "processing",
  "succeeded",
  "failed",
]);

export const providerErrorCategoryEnum = pgEnum("provider_error_category", [
  "timeout",
  "rate_limit",
  "provider_unavailable",
  "invalid_image",
  "refusal",
  "schema_invalid",
  "unknown",
]);

export const libraryListEnum = pgEnum("library_list", [
  "collection",
  "wishlist",
]);

export const catalogProviderEnum = pgEnum("catalog_provider", [
  "musicbrainz",
  "spotify",
]);
export const catalogEntityTypeEnum = pgEnum("catalog_entity_type", [
  "album",
  "release",
]);
export const recordConditionEnum = pgEnum("record_condition", [
  "mint",
  "near_mint",
  "very_good_plus",
  "very_good",
  "good_plus",
  "good",
  "fair",
  "poor",
]);

// P4.2 Task 3 (ADR-0028, superseding ADR-0005): a confirmation is recorded by
// `scan` before `core` has resolved a release or written a library row, so
// its outcome is a state, not just a timestamp.
export const confirmationStatusEnum = pgEnum("confirmation_status", [
  "pending",
  "completed",
]);

/**
 * Everything a user submits when confirming a scan (P4.2 Task 3, widened by
 * ADR-0028) or that P4.2 Task 7 denormalizes onto a saved library item, so a
 * library read never needs to join back into scan.scan_confirmations across
 * the schema boundary (ADR-0027) for the values it displays, sorts, and
 * searches by. Shared verbatim by `scanConfirmations.reviewedRelease` and
 * `libraryItems.confirmedRelease` so the two columns cannot drift in shape;
 * `processScanConfirmation` (`confirmation-processing-repository.ts`) builds
 * the latter directly from the `scan.confirmed.v1` event payload, which
 * already carries every one of these fields (`ScanConfirmedEventSchema`
 * spreads the identical `ReviewedReleaseShape`), so no cross-schema read is
 * needed at write time either.
 */
export interface ReviewedRelease {
  artist: string;
  title: string;
  releaseYear: number | null;
  label: string | null;
  catalogNumber: string | null;
  barcode: string | null;
  releaseDate: string | null;
  country: string | null;
  format: string | null;
  packaging: string | null;
  releaseStatus: string | null;
  catalogReference: {
    provider: "musicbrainz" | "spotify";
    // Null when the provider models no pressing entity (Spotify).
    releaseId: string | null;
    releaseGroupId: string;
    sourceUrl: string;
    fetchedAt: string;
  } | null;
  list: "collection" | "wishlist";
  notes: string | null;
  copy: {
    mediaCondition:
      | "mint"
      | "near_mint"
      | "very_good_plus"
      | "very_good"
      | "good_plus"
      | "good"
      | "fair"
      | "poor"
      | null;
    sleeveCondition:
      | "mint"
      | "near_mint"
      | "very_good_plus"
      | "very_good"
      | "good_plus"
      | "good"
      | "fair"
      | "poor"
      | null;
    location: string | null;
    notes: string | null;
    acquiredAt: string | null;
  } | null;
}

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clerkUserId: text("clerk_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    // P4.2 Task 6 (new ADR, superseding ADR-0014's deletion mechanism): set
    // the instant `DELETE /account` is durably accepted, before the account
    // is necessarily hard-deleted. A non-null value means the account is
    // scheduled for deletion -- `confirmScan` refuses new confirmations once
    // this is set, and the account is only hard-deleted once no
    // `scan_confirmations` row for the user is still `pending`, so an
    // in-flight confirmation's `users.id` reference always stays valid until
    // it settles.
    deletionRequestedAt: timestamp("deletion_requested_at", {
      withTimezone: true,
    }),
  },
  (table) => [uniqueIndex("users_clerk_user_id_unique").on(table.clerkUserId)],
);

export const batches = pgTable(
  "batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // P4.2 Task 7 (ADR-0030): plain UUID attribute, not a foreign key --
    // `core.users` is a different schema/role after migration 022's writer
    // switch. Validity is guaranteed by the authenticated request path that
    // writes it; deleting a user's scan data is `deleteScanDataForUser`'s
    // explicit delete (account-repository.ts), not a database cascade.
    userId: uuid("user_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("batches_user_id_idempotency_key_unique").on(
      table.userId,
      table.idempotencyKey,
    ),
    check(
      "batches_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
  ],
);

export const scans = pgTable(
  "scans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // P4.2 Task 7 (ADR-0030): plain UUID attribute, not a foreign key --
    // see the identical note on `batches.userId` above.
    userId: uuid("user_id").notNull(),
    batchId: uuid("batch_id").references(() => batches.id, {
      onDelete: "cascade",
    }),
    source: ingestionSourceEnum("source").notNull(),
    status: scanStatusEnum("status").default("awaiting_upload").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    submitIdempotencyKey: text("submit_idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    // ADR-0035: the user marked the suggestion as the wrong album.
    markedWrongAt: timestamp("marked_wrong_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("scans_user_id_idempotency_key_unique").on(
      table.userId,
      table.idempotencyKey,
    ),
    index("scans_user_id_status_created_at_idx").on(
      table.userId,
      table.status,
      table.createdAt,
    ),
    index("scans_batch_id_idx").on(table.batchId),
    check(
      "scans_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
    check(
      "scans_submit_idempotency_key_length_check",
      sql`${table.submitIdempotencyKey} is null or char_length(${table.submitIdempotencyKey}) between 1 and 255`,
    ),
  ],
);

export const outboxMessages = pgTable(
  "outbox_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    topic: text("topic").notNull(),
    // Not a foreign key: the outbox now carries events for aggregates outside
    // this schema (P4.2 Task 2, ADR-0027), so existence/ownership is an
    // application invariant enforced by the producer transaction rather than
    // a database constraint.
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    // Analysis-specific retry counter; other topics (e.g. a confirmation
    // event, which fires once) have none.
    attemptNumber: integer("attempt_number"),
    idempotencyKey: text("idempotency_key").notNull(),
    payload: jsonb("payload").notNull(),
    correlationId: text("correlation_id"),
    publishAttempts: integer("publish_attempts").default(0).notNull(),
    availableAt: timestamp("available_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("outbox_messages_idempotency_key_unique").on(
      table.idempotencyKey,
    ),
    index("outbox_messages_aggregate_idx").on(
      table.aggregateType,
      table.aggregateId,
    ),
    index("outbox_messages_pending_idx")
      .on(table.availableAt, table.createdAt)
      .where(sql`${table.publishedAt} is null`),
    check(
      "outbox_messages_topic_format_check",
      sql`${table.topic} ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.v[1-9][0-9]*$'`,
    ),
    check(
      "outbox_messages_aggregate_type_length_check",
      sql`char_length(${table.aggregateType}) between 1 and 63`,
    ),
    check(
      "outbox_messages_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
    check(
      "outbox_messages_publish_attempts_check",
      sql`${table.publishAttempts} >= 0`,
    ),
    check(
      "outbox_messages_attempt_number_check",
      sql`${table.attemptNumber} is null or ${table.attemptNumber} > 0`,
    ),
    check(
      "outbox_messages_correlation_id_length_check",
      sql`${table.correlationId} is null or char_length(${table.correlationId}) between 1 and 200`,
    ),
  ],
);

export const imageAssets = pgTable(
  "image_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scanId: uuid("scan_id")
      .notNull()
      .references(() => scans.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    objectKey: text("object_key").notNull(),
    filename: varchar("filename", { length: 255 }).notNull(),
    viewType: imageViewTypeEnum("view_type").notNull(),
    mimeType: imageMimeTypeEnum("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    checksumSha256: char("checksum_sha256", { length: 64 }).notNull(),
    cropProvenance: jsonb("crop_provenance").$type<CropProvenance>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    width: integer("width"),
    height: integer("height"),
    analysisSizeBytes: bigint("analysis_size_bytes", { mode: "number" }),
    analysisWidth: integer("analysis_width"),
    analysisHeight: integer("analysis_height"),
    thumbnailSizeBytes: bigint("thumbnail_size_bytes", { mode: "number" }),
    // ADR-0035: declared by the browser; null for legacy/multi-view uploads.
    captureMethod: text("capture_method").$type<CaptureMethod>(),
    // ADR-0035: 64-bit dHash of the normalized analysis image (16 hex digits),
    // set best-effort at upload completion. Correlates outcomes with images
    // without retaining pixels; never used to identify an album.
    perceptualHash: char("perceptual_hash", { length: 16 }),
  },
  (table) => [
    uniqueIndex("image_assets_object_key_unique").on(table.objectKey),
    uniqueIndex("image_assets_scan_id_idempotency_key_unique").on(
      table.scanId,
      table.idempotencyKey,
    ),
    index("image_assets_scan_id_idx").on(table.scanId),
    index("image_assets_scan_id_view_type_idx").on(
      table.scanId,
      table.viewType,
    ),
    check(
      "image_assets_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
    check(
      "image_assets_object_key_check",
      sql`char_length(${table.objectKey}) > 0`,
    ),
    check("image_assets_size_bytes_check", sql`${table.sizeBytes} > 0`),
    check(
      "image_assets_checksum_sha256_check",
      sql`${table.checksumSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "image_assets_capture_method_check",
      sql`${table.captureMethod} is null or ${table.captureMethod} in ('camera_shutter', 'camera_auto', 'file_upload')`,
    ),
    check(
      "image_assets_perceptual_hash_check",
      sql`${table.perceptualHash} is null or ${table.perceptualHash} ~ '^[0-9a-f]{16}$'`,
    ),
    check(
      "image_assets_dimensions_check",
      sql`(
          ${table.completedAt} is null
          and ${table.width} is null
          and ${table.height} is null
        ) or (
          ${table.completedAt} is not null
          and ${table.width} > 0
          and ${table.height} > 0
        )`,
    ),
    check(
      "image_assets_analysis_check",
      sql`(
          ${table.completedAt} is null
          and ${table.analysisSizeBytes} is null
          and ${table.analysisWidth} is null
          and ${table.analysisHeight} is null
          and ${table.thumbnailSizeBytes} is null
        ) or (
          ${table.completedAt} is not null
          and ${table.analysisSizeBytes} > 0
          and ${table.analysisWidth} > 0
          and ${table.analysisHeight} > 0
          and ${table.thumbnailSizeBytes} > 0
        )`,
    ),
  ],
);

export const scanAttempts = pgTable(
  "scan_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scanId: uuid("scan_id")
      .notNull()
      .references(() => scans.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    deliveryAttempt: integer("delivery_attempt").default(1).notNull(),
    status: scanAttemptStatusEnum("status").notNull(),
    correlationId: text("correlation_id"),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    providerResponseId: text("provider_response_id"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    totalTokens: integer("total_tokens"),
    durationMs: integer("duration_ms"),
    errorCategory: providerErrorCategoryEnum("error_category"),
    errorMessage: text("error_message"),
    observations: jsonb("observations").$type<string[]>().default([]).notNull(),
    needsReviewReasons: jsonb("needs_review_reasons")
      .$type<string[]>()
      .default([])
      .notNull(),
    outcomeReason: text("outcome_reason"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("scan_attempts_scan_delivery_attempt_unique").on(
      table.scanId,
      table.attemptNumber,
      table.deliveryAttempt,
    ),
    index("scan_attempts_scan_id_started_at_idx").on(
      table.scanId,
      table.startedAt,
    ),
    check(
      "scan_attempts_attempt_number_check",
      sql`${table.attemptNumber} > 0`,
    ),
    check(
      "scan_attempts_delivery_attempt_check",
      sql`${table.deliveryAttempt} > 0`,
    ),
    check("scan_attempts_model_check", sql`char_length(${table.model}) > 0`),
    check(
      "scan_attempts_correlation_id_length_check",
      sql`${table.correlationId} is null or char_length(${table.correlationId}) between 1 and 200`,
    ),
    check(
      "scan_attempts_prompt_version_check",
      sql`char_length(${table.promptVersion}) > 0`,
    ),
    check(
      "scan_attempts_token_usage_check",
      sql`(${table.inputTokens} is null or ${table.inputTokens} >= 0)
        and (${table.outputTokens} is null or ${table.outputTokens} >= 0)
        and (${table.totalTokens} is null or ${table.totalTokens} >= 0)`,
    ),
    check(
      "scan_attempts_terminal_fields_check",
      sql`(
          ${table.status} = 'processing'
          and ${table.completedAt} is null
          and ${table.durationMs} is null
          and ${table.errorCategory} is null
        ) or (
          ${table.status} = 'succeeded'
          and ${table.completedAt} is not null
          and ${table.durationMs} >= 0
          and ${table.providerResponseId} is not null
          and ${table.errorCategory} is null
        ) or (
          ${table.status} = 'failed'
          and ${table.completedAt} is not null
          and ${table.durationMs} >= 0
          and ${table.errorCategory} is not null
      )`,
    ),
    check(
      "scan_attempts_result_arrays_check",
      sql`jsonb_typeof(${table.observations}) = 'array'
        and jsonb_typeof(${table.needsReviewReasons}) = 'array'`,
    ),
    check(
      "scan_attempts_outcome_reason_check",
      sql`${table.outcomeReason} is null or ${table.outcomeReason} in (
        'no_candidates',
        'provider_review_reason',
        'low_confidence',
        'ambiguous_candidates',
        'high_confidence_clear_lead'
      )`,
    ),
  ],
);

export const scanCandidates = pgTable(
  "scan_candidates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scanAttemptId: uuid("scan_attempt_id")
      .notNull()
      .references(() => scanAttempts.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    artist: text("artist").notNull(),
    title: text("title").notNull(),
    releaseYear: integer("release_year"),
    label: text("label"),
    catalogNumber: text("catalog_number"),
    barcode: text("barcode"),
    confidence: real("confidence").notNull(),
    evidence: jsonb("evidence").$type<string[]>().default([]).notNull(),
    warnings: jsonb("warnings").$type<string[]>().default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("scan_candidates_attempt_rank_unique").on(
      table.scanAttemptId,
      table.rank,
    ),
    index("scan_candidates_attempt_idx").on(table.scanAttemptId),
    check("scan_candidates_rank_check", sql`${table.rank} > 0`),
    check(
      "scan_candidates_confidence_check",
      sql`${table.confidence} between 0 and 1`,
    ),
    check(
      "scan_candidates_artist_title_check",
      sql`char_length(${table.artist}) > 0 and char_length(${table.title}) > 0`,
    ),
    check(
      "scan_candidates_result_arrays_check",
      sql`jsonb_typeof(${table.evidence}) = 'array'
        and jsonb_typeof(${table.warnings}) = 'array'`,
    ),
  ],
);

export const catalogReferences = pgTable(
  "catalog_references",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: catalogProviderEnum("provider").notNull(),
    entityType: catalogEntityTypeEnum("entity_type").notNull(),
    externalId: varchar("external_id", { length: 255 }).notNull(),
    albumId: uuid("album_id").references(() => albums.id, {
      onDelete: "cascade",
    }),
    releaseId: uuid("release_id").references(() => releases.id, {
      onDelete: "cascade",
    }),
    sourceUrl: text("source_url").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("catalog_references_external_identity_unique").on(
      table.provider,
      table.entityType,
      table.externalId,
    ),
    index("catalog_references_album_id_idx").on(table.albumId),
    index("catalog_references_release_id_idx").on(table.releaseId),
    check(
      "catalog_references_owner_check",
      sql`(${table.entityType} = 'album'::catalog_entity_type and ${table.albumId} is not null and ${table.releaseId} is null)
        or (${table.entityType} = 'release'::catalog_entity_type and ${table.releaseId} is not null and ${table.albumId} is null)`,
    ),
  ],
);

export const albums = pgTable(
  "albums",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    artist: varchar("artist", { length: 255 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    normalizedArtist: varchar("normalized_artist", { length: 255 }).notNull(),
    normalizedTitle: varchar("normalized_title", { length: 255 }).notNull(),
    // The Spotify album this one was verified to be (migration 028, ADR-0037).
    // Only the ID is kept: the cover and the rest come from the discovery
    // service's shared short-lived cache, never from this database. Written
    // only by the server's own lookup, never from a client-sent reference, so
    // one user cannot point everyone's copy of an album at another album. Not
    // unique: two spellings of one album can both name the same Spotify album.
    spotifyAlbumId: varchar("spotify_album_id", { length: 22 }),
    // When a lookup last ran on this album, found or not. With no link it means
    // "looked, nothing there" for every user until it ages out.
    officialCheckedAt: timestamp("official_checked_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("albums_normalized_identity_unique").on(
      table.normalizedArtist,
      table.normalizedTitle,
    ),
    index("albums_spotify_album_id_idx")
      .on(table.spotifyAlbumId)
      .where(sql`${table.spotifyAlbumId} is not null`),
    check(
      "albums_spotify_album_id_check",
      sql`${table.spotifyAlbumId} is null or ${table.spotifyAlbumId} ~ '^[A-Za-z0-9]{22}$'`,
    ),
  ],
);

export const releases = pgTable(
  "releases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    albumId: uuid("album_id")
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    identityKey: char("identity_key", { length: 64 }).notNull(),
    releaseYear: integer("release_year"),
    releaseDate: varchar("release_date", { length: 10 }),
    country: varchar("country", { length: 10 }),
    format: varchar("format", { length: 255 }),
    packaging: varchar("packaging", { length: 255 }),
    releaseStatus: varchar("release_status", { length: 100 }),
    label: varchar("label", { length: 255 }),
    catalogNumber: varchar("catalog_number", { length: 255 }),
    barcode: varchar("barcode", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("releases_identity_key_unique").on(table.identityKey),
    index("releases_album_id_idx").on(table.albumId),
    check(
      "releases_year_check",
      sql`${table.releaseYear} is null or ${table.releaseYear} between 1900 and 2200`,
    ),
    check(
      "releases_identity_key_check",
      sql`${table.identityKey} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const libraryItems = pgTable(
  "library_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    releaseId: uuid("release_id")
      .notNull()
      .references(() => releases.id, { onDelete: "cascade" }),
    list: libraryListEnum("list").notNull(),
    notes: text("notes"),
    // Not a foreign key (P4.2 Task 7, ADR-0030): `scans` is a `scan` table, a
    // different schema/role after migration 022. A fixed audit reference now
    // -- deleting the scan no longer nulls this column the way the old
    // `ON DELETE SET NULL` FK did, so a library item keeps naming the scan it
    // came from for as long as the item exists. Display is unaffected: reads
    // use `confirmedRelease` below, not a live join through this id.
    confirmedFromScanId: uuid("confirmed_from_scan_id"),
    // P4.2 Task 7 (new ADR): denormalized snapshot of the scan confirmation
    // that produced or last updated this item -- see `ReviewedRelease` above.
    // Null for an item placed with no scan (ADR-0019's /discover path).
    // Reads (sorting, search, serialization) use this instead of joining into
    // scan.scan_confirmations, which is no longer possible in one query once
    // scan and core are separate roles/connections (Task 7's writer switch).
    confirmedRelease: jsonb("confirmed_release").$type<ReviewedRelease>(),
    // A favorite is an attribute of this saved relationship, not a third
    // list (ADR-0021): set in either list, cleared with the row.
    favoritedAt: timestamp("favorited_at", { withTimezone: true }),
    // The user's own star rating, 1 to 5, or null when unrated (migration 029,
    // ADR-0038). Private to the user and removed with the record.
    rating: smallint("rating"),
    // Superseded by `albums.spotifyAlbumId` (migration 028, ADR-0037): the
    // official album is now shared by every user of the album, and its content
    // is cached rather than stored per user. Migration 028 empties
    // `officialMatch`; nothing writes either column any more, and a later
    // migration drops them once no running version reads them.
    officialMatch: jsonb("official_match").$type<OfficialMatch>(),
    officialMatchCheckedAt: timestamp("official_match_checked_at", {
      withTimezone: true,
    }),
    // The user hid the official album for this record only (ADR-0036 rule 5,
    // kept per user): the record shows as a custom entry to them and nobody
    // else is affected. Cleared by "look again".
    officialUnlinkedAt: timestamp("official_unlinked_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("library_items_user_release_unique").on(
      table.userId,
      table.releaseId,
    ),
    index("library_items_user_list_created_idx").on(
      table.userId,
      table.list,
      table.createdAt,
    ),
    index("library_items_user_favorited_at_idx")
      .on(table.userId, table.favoritedAt)
      .where(sql`${table.favoritedAt} is not null`),
    check(
      "library_items_rating_check",
      sql`${table.rating} is null or ${table.rating} between 1 and 5`,
    ),
    check(
      "library_items_notes_length_check",
      sql`${table.notes} is null or char_length(${table.notes}) <= 2000`,
    ),
    check(
      "library_items_confirmed_release_check",
      sql`${table.confirmedRelease} is null or jsonb_typeof(${table.confirmedRelease}) = 'object'`,
    ),
  ],
);

/**
 * A user's own 1 to 5 rating of a Spotify album, saved or not (migration 030,
 * ADR-0038). Keyed by the Spotify album ID, the one identity a Discover album has
 * before it is saved; a saved record reads it through its album's verified link.
 * Private to the user and removed with the account.
 */
export const albumRatings = pgTable(
  "album_ratings",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spotifyAlbumId: varchar("spotify_album_id", { length: 22 }).notNull(),
    rating: smallint("rating").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.spotifyAlbumId] }),
    // Serves the community averages, which group every user's ratings by album
    // (migration 031, ADR-0039).
    index("album_ratings_spotify_album_id_idx").on(
      table.spotifyAlbumId,
      table.rating,
    ),
    check("album_ratings_rating_check", sql`${table.rating} between 1 and 5`),
    check(
      "album_ratings_spotify_album_id_check",
      sql`${table.spotifyAlbumId} ~ '^[A-Za-z0-9]{22}$'`,
    ),
  ],
);

export const libraryCopies = pgTable(
  "library_copies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    libraryItemId: uuid("library_item_id")
      .notNull()
      .references(() => libraryItems.id, { onDelete: "cascade" }),
    releaseId: uuid("release_id")
      .notNull()
      .references(() => releases.id, { onDelete: "cascade" }),
    // Not a foreign key (P4.2 Task 7, ADR-0030): see the identical note on
    // `libraryItems.confirmedFromScanId` above.
    confirmedFromScanId: uuid("confirmed_from_scan_id"),
    mediaCondition: recordConditionEnum("media_condition"),
    sleeveCondition: recordConditionEnum("sleeve_condition"),
    location: varchar("location", { length: 255 }),
    notes: text("notes"),
    acquiredAt: date("acquired_at", { mode: "string" }),
    // Set only on copies added through POST /library/{itemId}/copies
    // (ADR-0024): the key that request carried and a fingerprint of its
    // body, so a retry returns this copy instead of recording another.
    idempotencyKey: text("idempotency_key"),
    requestFingerprint: char("request_fingerprint", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("library_copies_library_item_created_idx").on(
      table.libraryItemId,
      table.createdAt,
    ),
    index("library_copies_release_id_idx").on(table.releaseId),
    uniqueIndex("library_copies_user_idempotency_key_unique")
      .on(table.userId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    check(
      "library_copies_notes_length_check",
      sql`${table.notes} is null or char_length(${table.notes}) <= 2000`,
    ),
    check(
      "library_copies_idempotency_key_length_check",
      sql`${table.idempotencyKey} is null or char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
    check(
      "library_copies_idempotency_fingerprint_check",
      sql`(${table.idempotencyKey} is null) = (${table.requestFingerprint} is null)`,
    ),
  ],
);

export const playlists = pgTable(
  "playlists",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    normalizedName: varchar("normalized_name", { length: 100 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("playlists_user_normalized_name_unique").on(
      table.userId,
      table.normalizedName,
    ),
    index("playlists_user_updated_at_idx").on(table.userId, table.updatedAt),
    check(
      "playlists_name_check",
      sql`char_length(${table.name}) between 1 and 100`,
    ),
    check(
      "playlists_normalized_name_check",
      sql`char_length(${table.normalizedName}) between 1 and 100`,
    ),
  ],
);

export const playlistEntries = pgTable(
  "playlist_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    playlistId: uuid("playlist_id")
      .notNull()
      .references(() => playlists.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A saved release, never a bare catalog result; removing the saved
    // record removes its entries from every playlist.
    libraryItemId: uuid("library_item_id")
      .notNull()
      .references(() => libraryItems.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("playlist_entries_playlist_item_unique").on(
      table.playlistId,
      table.libraryItemId,
    ),
    uniqueIndex("playlist_entries_playlist_position_unique").on(
      table.playlistId,
      table.position,
    ),
    index("playlist_entries_library_item_id_idx").on(table.libraryItemId),
    check("playlist_entries_position_check", sql`${table.position} > 0`),
  ],
);

export const scanConfirmations = pgTable(
  "scan_confirmations",
  {
    scanId: uuid("scan_id")
      .primaryKey()
      .references(() => scans.id, { onDelete: "cascade" }),
    // P4.2 Task 7 (ADR-0030): plain UUID attribute, not a foreign key --
    // see the identical note on `batches.userId` above.
    userId: uuid("user_id").notNull(),
    selectedCandidateId: uuid("selected_candidate_id").references(
      () => scanCandidates.id,
      { onDelete: "set null" },
    ),
    // Nullable (P4.2 Task 3): unknown until the core consumer resolves a
    // release. Not a foreign key (P4.2 Task 7, ADR-0030): `releases` is a
    // `core` table, a different schema/role after migration 022, so no
    // cross-schema constraint can exist at all -- this row's own
    // `reviewedRelease` jsonb is already a durable audit projection of
    // everything that was confirmed, independent of `releaseId`'s value. A
    // `completed` row's `release_id` still cannot actually go null in
    // practice: `scan_confirmations_status_consistency_check` below requires
    // it non-null whenever `status = 'completed'`, and application code never
    // nulls it (nothing deletes a `releases` row) -- protected-history
    // behavior for a completed confirmation is unchanged from ADR-0029.
    releaseId: uuid("release_id"),
    // Nullable so removing a saved record keeps this audit row (ADR-0018);
    // scan_id, release_id, reviewed_release, and confirmed_at still record
    // exactly what was confirmed. Also null, distinguishably, while `status`
    // is `pending` (P4.2 Task 3) -- see the status-consistency check below.
    // Not a foreign key (P4.2 Task 7, ADR-0030): `library_items`/
    // `library_copies` are `core` tables. `deleteLibraryItem`/
    // `deleteLibraryCopy` (`library-repository.ts`) now best-effort null
    // these directly after their own `core` transaction commits, replacing
    // the `ON DELETE SET NULL` this FK used to provide;
    // `readConfirmationResponse` (`confirmation-repository.ts`) checks
    // liveness on `coreDb` and lazily self-heals a stale reference on read,
    // so a crash between the two writes cannot leave this row permanently
    // wrong.
    libraryItemId: uuid("library_item_id"),
    copyId: uuid("copy_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestFingerprint: char("request_fingerprint", { length: 64 }).notNull(),
    // P4.2 Task 3: widened from release-identity fields only to also carry
    // the submitted list/notes/copy, since the core consumer (a separate
    // transaction, possibly a separate process by Task 7) needs everything
    // the user submitted from this one durable row, not just the parts
    // `confirmScan` itself used to resolve a release.
    reviewedRelease: jsonb("reviewed_release")
      .$type<ReviewedRelease>()
      .notNull(),
    // P4.2 Task 3: `status` records where in the async pipeline this
    // confirmation is. `pending` is set by `confirmScan`'s own transaction;
    // `completed` is set later, by `applyConfirmationCompletion` projecting
    // the core consumer's completion event -- never by `confirmScan` itself.
    status: confirmationStatusEnum("status").notNull().default("pending"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("scan_confirmations_user_idempotency_unique").on(
      table.userId,
      table.idempotencyKey,
    ),
    check(
      "scan_confirmations_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
    check(
      "scan_confirmations_request_fingerprint_check",
      sql`${table.requestFingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "scan_confirmations_reviewed_release_check",
      sql`jsonb_typeof(${table.reviewedRelease}) = 'object'`,
    ),
    check(
      "scan_confirmations_status_consistency_check",
      sql`(
          ${table.status} = 'pending'
          and ${table.releaseId} is null
          and ${table.libraryItemId} is null
          and ${table.copyId} is null
          and ${table.completedAt} is null
        ) or (
          ${table.status} = 'completed'
          and ${table.releaseId} is not null
          and ${table.completedAt} is not null
        )`,
    ),
  ],
);

// P4.2 Task 7 (new ADR): scan's own local mirror of
// `core.users.deletion_requested_at`. `confirmScan` used to read that column
// live (`FOR SHARE`, ADR-0029) to refuse a new confirmation once an account's
// deletion was requested; once scan and core are separate roles with no
// cross-schema GRANT, scan can no longer read core's table at all. `DELETE
// /api/v1/account` writes a row here (via the scan connection) before
// marking `core.users` (via the core connection), so the fail-safe direction
// is "confirmations are refused slightly before the account is actually
// gone," never the reverse.
export const accountDeletions = pgTable("account_deletions", {
  userId: uuid("user_id").primaryKey(),
  requestedAt: timestamp("requested_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type AccountDeletionRow = typeof accountDeletions.$inferSelect;

// P4.2 Task 3 (ADR-0028): core-owned per ADR-0027 (moved to the `core`
// schema by P4.2 Task 7's migration 021). One row per confirmation,
// completed at most once, so this single table plays
// both the "inbox dedupe receipt" role (the unique `idempotencyKey` is the
// duplicate-delivery guard for `processScanConfirmation`) and the
// "completion event to dispatch" role (`payload`/`publishAttempts`/
// `availableAt`/`publishedAt`/`lastError`, claimed by
// `dispatchNextConfirmationReceipt` the same way `outbox_messages` rows are
// claimed) -- deliberately not the generalized multi-topic `outbox_messages`
// shape, since there is exactly one topic here and no aggregate-type
// registry to speak of.
export const confirmationReceipts = pgTable(
  "confirmation_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // Not a foreign key: crosses into scan's ownership (ADR-0027), an
    // application invariant enforced by the producing transaction, the same
    // pattern Task 2 already established for outbox_messages.aggregateId.
    scanId: uuid("scan_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    topic: text("topic").notNull().default("confirmation.completed.v1"),
    // Nullable with `set null` (not `restrict`, P4.2 Task 6, new ADR),
    // matching this row's own `libraryItemId`/`copyId` columns below and
    // `scanConfirmations.releaseId`'s own updated policy: this row is a
    // dedupe/audit record, not a protected reference, so it must not block
    // removing the release it named. `payload` keeps the original ID for
    // history even once nulled.
    releaseId: uuid("release_id").references(() => releases.id, {
      onDelete: "set null",
    }),
    // Nullable with `set null` (not `restrict`), matching
    // scan_confirmations' own pattern: this row is a dedupe/audit record, not
    // a protected reference, so removing the library item it named (a normal
    // user action independent of account deletion, ADR-0018) or deleting the
    // whole account must not be blocked by it. `payload` keeps the original
    // ID for history even once nulled.
    libraryItemId: uuid("library_item_id").references(() => libraryItems.id, {
      onDelete: "set null",
    }),
    copyId: uuid("copy_id").references(() => libraryCopies.id, {
      onDelete: "set null",
    }),
    payload: jsonb("payload").notNull(),
    publishAttempts: integer("publish_attempts").default(0).notNull(),
    availableAt: timestamp("available_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    lastError: text("last_error"),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("confirmation_receipts_idempotency_key_unique").on(
      table.idempotencyKey,
    ),
    index("confirmation_receipts_scan_id_idx").on(table.scanId),
    index("confirmation_receipts_pending_idx")
      .on(table.availableAt, table.createdAt)
      .where(sql`${table.publishedAt} is null`),
    check(
      "confirmation_receipts_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`,
    ),
    check(
      "confirmation_receipts_publish_attempts_check",
      sql`${table.publishAttempts} >= 0`,
    ),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type BatchRow = typeof batches.$inferSelect;
export type NewBatchRow = typeof batches.$inferInsert;
export type ScanRow = typeof scans.$inferSelect;
export type NewScanRow = typeof scans.$inferInsert;
export type ImageAssetRow = typeof imageAssets.$inferSelect;
export type NewImageAssetRow = typeof imageAssets.$inferInsert;
export type ScanAttemptRow = typeof scanAttempts.$inferSelect;
export type NewScanAttemptRow = typeof scanAttempts.$inferInsert;
export type OutboxMessageRow = typeof outboxMessages.$inferSelect;
export type NewOutboxMessageRow = typeof outboxMessages.$inferInsert;
export type ScanCandidateRow = typeof scanCandidates.$inferSelect;
export type NewScanCandidateRow = typeof scanCandidates.$inferInsert;
export type AlbumRow = typeof albums.$inferSelect;
export type ReleaseRow = typeof releases.$inferSelect;
export type LibraryItemRow = typeof libraryItems.$inferSelect;
export type LibraryCopyRow = typeof libraryCopies.$inferSelect;
export type CatalogReferenceRow = typeof catalogReferences.$inferSelect;
export type PlaylistRow = typeof playlists.$inferSelect;
export type PlaylistEntryRow = typeof playlistEntries.$inferSelect;
export type ScanConfirmationRow = typeof scanConfirmations.$inferSelect;
export type ConfirmationReceiptRow = typeof confirmationReceipts.$inferSelect;
export type NewConfirmationReceiptRow =
  typeof confirmationReceipts.$inferInsert;
