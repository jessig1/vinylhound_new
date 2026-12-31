import { z } from "zod";

import { IngestionSourceSchema, ScanStatusSchema } from "./scan.ts";
import {
  CaptureMethodSchema,
  CropProvenanceSchema,
  ImageMimeTypeSchema,
  ImageViewTypeSchema,
} from "./upload.ts";
import {
  LibraryListSchema,
  LibraryRatingSchema,
  RecordConditionSchema,
} from "./library.ts";
import { PLAYLIST_NAME_MAX_LENGTH } from "./playlist.ts";

export const AccountExportScanSchema = z
  .object({
    id: z.string().uuid(),
    batchId: z.string().uuid().nullable(),
    source: IngestionSourceSchema,
    status: ScanStatusSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    submittedAt: z.string().datetime().nullable(),
    completedAt: z.string().datetime().nullable(),
    markedWrongAt: z.string().datetime().nullable().optional(),
  })
  .strict();

export const AccountExportImageSchema = z
  .object({
    id: z.string().uuid(),
    scanId: z.string().uuid(),
    objectKey: z.string().min(1),
    filename: z.string().min(1),
    viewType: ImageViewTypeSchema,
    mimeType: ImageMimeTypeSchema,
    sizeBytes: z.number().int().positive(),
    checksumSha256: z.string().min(1),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    // Optional so exports frozen before these fields existed still parse.
    // ADR-0033's crop provenance had been emitted without being declared
    // here, which made the strict server-side parse reject image exports.
    cropProvenance: CropProvenanceSchema.nullable().optional(),
    // ADR-0035 capture signals.
    captureMethod: CaptureMethodSchema.nullable().optional(),
    perceptualHash: z
      .string()
      .regex(/^[0-9a-f]{16}$/)
      .nullable()
      .optional(),
  })
  .strict();

export const AccountExportAttemptSchema = z
  .object({
    id: z.string().uuid(),
    scanId: z.string().uuid(),
    attemptNumber: z.number().int().positive(),
    status: z.enum(["processing", "succeeded", "failed"]),
    model: z.string().min(1),
    promptVersion: z.string().min(1),
    startedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    totalTokens: z.number().int().nonnegative().nullable(),
  })
  .strict();

export const AccountExportConfirmationSchema = z
  .object({
    scanId: z.string().uuid(),
    // Null once the saved record this decision produced was removed
    // (ADR-0018). The decision itself is still the user's data and is
    // exported, so both the item reference and its list can be absent.
    libraryItemId: z.string().uuid().nullable(),
    // Null while the async confirmation pipeline (P4.2 Task 3) has not yet
    // resolved a release for a `pending` confirmation.
    releaseId: z.string().uuid().nullable(),
    status: z.enum(["pending", "completed"]),
    artist: z.string().min(1),
    title: z.string().min(1),
    list: LibraryListSchema.nullable(),
    confirmedAt: z.string().datetime(),
  })
  .strict();

export const AccountExportLibraryItemSchema = z
  .object({
    id: z.string().uuid(),
    releaseId: z.string().uuid(),
    list: LibraryListSchema,
    notes: z.string().nullable(),
    confirmedFromScanId: z.string().uuid().nullable(),
    favoritedAt: z.string().datetime().nullable(),
    // Plain optional: an export frozen before ratings existed has no such key
    // (ADR-0022). The server always emits it, null when the record is unrated.
    rating: LibraryRatingSchema.nullable().optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

/**
 * A rating the user gave a Spotify album directly (ADR-0038). It outlives any
 * saved record of that album, so it is exported on its own.
 */
export const AccountExportAlbumRatingSchema = z
  .object({
    spotifyAlbumId: z.string().regex(/^[A-Za-z0-9]{22}$/),
    rating: LibraryRatingSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const AccountExportLibraryCopySchema = z
  .object({
    id: z.string().uuid(),
    libraryItemId: z.string().uuid(),
    releaseId: z.string().uuid(),
    mediaCondition: RecordConditionSchema.nullable(),
    sleeveCondition: RecordConditionSchema.nullable(),
    location: z.string().nullable(),
    notes: z.string().nullable(),
    acquiredAt: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const AccountExportPlaylistSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(PLAYLIST_NAME_MAX_LENGTH),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const AccountExportPlaylistEntrySchema = z
  .object({
    id: z.string().uuid(),
    playlistId: z.string().uuid(),
    libraryItemId: z.string().uuid(),
    position: z.number().int().positive(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const AccountExportBatchSchema = z
  .object({
    id: z.string().uuid(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const AccountExportResponseSchema = z
  .object({
    exportedAt: z.string().datetime(),
    account: z
      .object({
        id: z.string().uuid(),
        createdAt: z.string().datetime(),
      })
      .strict(),
    batches: z.array(AccountExportBatchSchema),
    scans: z.array(AccountExportScanSchema),
    images: z.array(AccountExportImageSchema),
    attempts: z.array(AccountExportAttemptSchema),
    confirmations: z.array(AccountExportConfirmationSchema),
    libraryItems: z.array(AccountExportLibraryItemSchema),
    libraryCopies: z.array(AccountExportLibraryCopySchema),
    playlists: z.array(AccountExportPlaylistSchema),
    playlistEntries: z.array(AccountExportPlaylistEntrySchema),
    // Plain optional: an export frozen before album ratings existed has no such
    // key (ADR-0022). The server always emits it.
    albumRatings: z.array(AccountExportAlbumRatingSchema).optional(),
  })
  .strict();

export const DeleteAccountResponseSchema = z
  .object({
    id: z.string().uuid(),
    // P4.2 Task 6 (new ADR): "deleted" if the account had no pending scan
    // confirmations and was hard-deleted immediately, the same synchronous
    // behavior this endpoint always had. "pending" means deletion was
    // durably accepted (no new confirmation can start) but deferred until
    // an in-flight confirmation settles -- the caller's account is not yet
    // gone, and no further action is required; the background sweep
    // finishes it.
    status: z.enum(["deleted", "pending"]),
  })
  .strict();

export type AccountExportResponse = z.infer<typeof AccountExportResponseSchema>;
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;
