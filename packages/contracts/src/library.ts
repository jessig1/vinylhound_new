import { z } from "zod";

import { CatalogReferenceSchema } from "./catalog.ts";
import { DiscoveryIdSchema } from "./discovery.ts";

export const LibraryListSchema = z.enum(["collection", "wishlist"]);
export type LibraryList = z.infer<typeof LibraryListSchema>;

export const LibrarySortSchema = z.enum(["recent", "artist", "title"]);
export type LibrarySort = z.infer<typeof LibrarySortSchema>;

export const LIBRARY_SEARCH_QUERY_MAX_LENGTH = 200;
export const LIBRARY_PAGE_SIZE_DEFAULT = 50;
export const LIBRARY_PAGE_SIZE_MAX = 100;
export const LIBRARY_CURSOR_MAX_LENGTH = 1024;
/**
 * Physical copies one saved record can hold. Bounds the `copies` array every
 * list response embeds, so it is enforced where copies are added rather than
 * discovered when a response fails to serialize.
 */
export const MAX_LIBRARY_COPIES_PER_ITEM = 100;

/**
 * Search, sort and page parameters shared by every read of saved records.
 * Reads are keyset-paginated (ADR-0023): `cursor` is the opaque `nextCursor`
 * a previous page returned under the same `sort`, and a page never overlaps
 * or skips the one before it however the library changes in between. The
 * server rejects a cursor it cannot read, or one issued under a different
 * sort, with `400 invalid_cursor`. `limit` is read from a query string, so
 * it is coerced from its text form.
 */
const LibraryFilterShape = {
  q: z
    .string()
    .trim()
    .max(LIBRARY_SEARCH_QUERY_MAX_LENGTH)
    .optional()
    .transform((value) => (value ? value : undefined)),
  sort: LibrarySortSchema.optional().default("recent"),
  cursor: z.string().min(1).max(LIBRARY_CURSOR_MAX_LENGTH).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIBRARY_PAGE_SIZE_MAX)
    .default(LIBRARY_PAGE_SIZE_DEFAULT),
};

export const LibraryQuerySchema = z
  .object({
    list: LibraryListSchema,
    ...LibraryFilterShape,
  })
  .strict();
export type LibraryQuery = z.infer<typeof LibraryQuerySchema>;

/**
 * `GET /library/favorites` reads favorites across both lists, so it takes no
 * `list` — a favorite is an attribute of a saved record, not a third list.
 */
export const FavoritesQuerySchema = z.object(LibraryFilterShape).strict();
export type FavoritesQuery = z.infer<typeof FavoritesQuerySchema>;

export const LIBRARY_RATING_MIN = 1;
export const LIBRARY_RATING_MAX = 5;

/**
 * A star rating: a whole number from 1 to 5. "Not rated" is `null` where a
 * field is nullable, never 0, so a stored value is always a deliberate choice
 * (ADR-0038).
 */
export const LibraryRatingSchema = z
  .number()
  .int()
  .min(LIBRARY_RATING_MIN)
  .max(LIBRARY_RATING_MAX);

export const RecordConditionSchema = z.enum([
  "mint",
  "near_mint",
  "very_good_plus",
  "very_good",
  "good_plus",
  "good",
  "fair",
  "poor",
]);

export const CopyDetailsInputSchema = z
  .object({
    mediaCondition: RecordConditionSchema.nullable().default(null),
    sleeveCondition: RecordConditionSchema.nullable().default(null),
    location: z.string().trim().min(1).max(255).nullable().default(null),
    notes: z.string().trim().max(2_000).nullable().default(null),
    acquiredAt: z.iso.date().nullable().default(null),
  })
  .strict();

/**
 * The reviewed release fields a user commits to, shared by the two ways a
 * record enters the library: confirming a scan, and placing a catalog result
 * directly from `/discover` with no scan involved. Keeping one shape means a
 * saved record carries identical fields whichever door it came through.
 */
export const ReviewedReleaseShape = {
  artist: z.string().trim().min(1).max(255),
  title: z.string().trim().min(1).max(255),
  releaseYear: z.number().int().min(1900).max(2200).nullable(),
  label: z.string().trim().min(1).max(255).nullable(),
  catalogNumber: z.string().trim().min(1).max(255).nullable(),
  barcode: z.string().trim().min(1).max(255).nullable(),
  releaseDate: z
    .string()
    .regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/)
    .nullable()
    .default(null),
  country: z.string().trim().min(1).max(10).nullable().default(null),
  format: z.string().trim().min(1).max(255).nullable().default(null),
  packaging: z.string().trim().min(1).max(255).nullable().default(null),
  releaseStatus: z.string().trim().min(1).max(100).nullable().default(null),
  catalogReference: CatalogReferenceSchema.nullable().default(null),
  list: LibraryListSchema,
  notes: z.string().trim().max(2_000).nullable(),
  copy: CopyDetailsInputSchema.nullable().default(null),
};

function rejectWishlistCopy(
  value: { list: LibraryList; copy: unknown },
  context: z.RefinementCtx,
) {
  if (value.list === "wishlist" && value.copy !== null) {
    context.addIssue({
      code: "custom",
      path: ["copy"],
      message: "Wishlist entries cannot include an owned copy.",
    });
  }
}

export const ConfirmScanRequestSchema = z
  .object({
    selectedCandidateId: z.string().uuid().nullable(),
    ...ReviewedReleaseShape,
  })
  .strict()
  .superRefine(rejectWishlistCopy);

/**
 * Placing a release into the library straight from discovery. Identical to a
 * scan confirmation minus the scan: there is no candidate to select and no
 * image history, so none is invented — the saved record's
 * `confirmedFromScanId` stays null and no `scan_confirmations` audit row is
 * written, because no scan was reviewed.
 */
export const PlaceLibraryReleaseSchema = z
  .object(ReviewedReleaseShape)
  .strict()
  .superRefine(rejectWishlistCopy);

export const ConfirmedReleaseSchema = z
  .object({
    id: z.string().uuid(),
    artist: z.string().min(1),
    title: z.string().min(1),
    releaseYear: z.number().int().nullable(),
    label: z.string().nullable(),
    catalogNumber: z.string().nullable(),
    barcode: z.string().nullable(),
    releaseDate: z.string().nullable(),
    country: z.string().nullable(),
    format: z.string().nullable(),
    packaging: z.string().nullable(),
    releaseStatus: z.string().nullable(),
    catalogReference: CatalogReferenceSchema.nullable(),
  })
  .strict();

export const LibraryCopySchema = z
  .object({
    id: z.string().uuid(),
    mediaCondition: RecordConditionSchema.nullable(),
    sleeveCondition: RecordConditionSchema.nullable(),
    location: z.string().nullable(),
    notes: z.string().nullable(),
    acquiredAt: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const PlaceLibraryReleaseResponseSchema = z
  .object({
    release: ConfirmedReleaseSchema,
    libraryItem: z
      .object({
        id: z.string().uuid(),
        list: LibraryListSchema,
        notes: z.string().nullable(),
        copy: LibraryCopySchema.nullable(),
      })
      .strict(),
    placedAt: z.string().datetime(),
  })
  .strict();

/**
 * Body of `POST /library/{itemId}/copies`: a second pressing of a record the
 * user already owns, or a copy recorded again after the last one was removed
 * (ADR-0024). Every field is optional and defaults to null, so `{}` records a
 * blank copy exactly as a collection placement does. The request needs an
 * `Idempotency-Key`: a copy has no natural identity — two blank copies are
 * legitimately distinct — so a retried request is recognized by its key.
 */
export const CreateLibraryCopySchema = CopyDetailsInputSchema;

export const UpdateLibraryCopySchema = z
  .object({
    mediaCondition: RecordConditionSchema.nullable().optional(),
    sleeveCondition: RecordConditionSchema.nullable().optional(),
    location: z.string().trim().min(1).max(255).nullable().optional(),
    notes: z.string().trim().max(2_000).nullable().optional(),
    acquiredAt: z.iso.date().nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Object.keys(value).length === 0) {
      context.addIssue({
        code: "custom",
        message: "Provide a copy field to update.",
      });
    }
  });

export const DeleteLibraryCopyResponseSchema = z
  .object({ id: z.string().uuid() })
  .strict();

/**
 * P4.2 Task 3: a confirmation is recorded before the core consumer has
 * resolved a release or written a library row, so `release`/`libraryItem`
 * are null until `status` (added here) is `"completed"`. Both new fields are
 * plain optional (no default), not just nullable, so a response fixture
 * frozen before this change -- which has neither key at all -- still
 * round-trips unchanged (ADR-0022).
 */
export const ScanConfirmationSummarySchema = z
  .object({
    selectedCandidateId: z.string().uuid().nullable(),
    release: ConfirmedReleaseSchema.nullable(),
    libraryItem: z
      .object({
        id: z.string().uuid(),
        list: LibraryListSchema,
        notes: z.string().nullable(),
        copy: LibraryCopySchema.nullable(),
      })
      .strict()
      .nullable(),
    status: z.enum(["pending", "completed"]).optional(),
    confirmedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable().optional(),
  })
  .strict();

export const ConfirmScanResponseSchema = ScanConfirmationSummarySchema.extend({
  scanId: z.string().uuid(),
}).strict();

/**
 * Enough to request a signed read of the cover photo the item was confirmed
 * from, through the existing scan-scoped image endpoint. Null whenever the
 * item has no scan history or its scan kept no completed image.
 */
export const LibraryCoverImageSchema = z
  .object({
    scanId: z.string().uuid(),
    imageId: z.string().uuid(),
  })
  .strict();

/**
 * The official release a saved record was matched to, and the artwork that
 * goes with it. This is *album-concept* evidence only (ADR-0019): it never
 * says which pressing the user holds, so it lives apart from the confirmed
 * release the user reviewed and never rewrites it. It is set by the server
 * from a discovery lookup -- no request carries one -- so `coverUrl` is always
 * a provider URL the server itself read.
 */
export const OfficialMatchSchema = z
  .object({
    provider: z.literal("spotify"),
    albumId: DiscoveryIdSchema,
    coverUrl: z.url(),
    sourceUrl: z.url(),
    matchedAt: z.string().datetime(),
  })
  .strict();

export const LibraryItemResultSchema = z
  .object({
    id: z.string().uuid(),
    list: LibraryListSchema,
    notes: z.string().nullable(),
    release: ConfirmedReleaseSchema,
    // Zero for a wishlist record, and for a collection record whose copies
    // were all removed: the list is the user's statement of ownership, the
    // copies are its inventory, and removing the last copy changes only the
    // inventory (ADR-0024).
    copyCount: z.number().int().nonnegative(),
    copies: z.array(LibraryCopySchema).max(MAX_LIBRARY_COPIES_PER_ITEM),
    confirmedFromScanId: z.string().uuid().nullable(),
    coverImage: LibraryCoverImageSchema.nullable(),
    // The shared album this record sits on, and the key of its album page. The
    // same for every user who has the album (ADR-0037). Plain optional so a
    // response frozen before it existed still round-trips (ADR-0022).
    albumId: z.string().uuid().optional(),
    // The Spotify album this record is linked to, verified by the server, or
    // null for a custom entry (never matched, or the user unlinked it). The
    // link is shared; the cover and facts behind it are read from the cache.
    officialAlbumId: DiscoveryIdSchema.nullable().optional(),
    // The official match for this record, hydrated from the shared cache when
    // the response is built: the cover and page of `officialAlbumId`. Null while
    // the cache is cold or the record is a custom entry.
    officialMatch: OfficialMatchSchema.nullable().optional(),
    // Whether anything more is worth asking about this record. Null means a
    // lookup (or a cache fill) is still due; a date means there is nothing more
    // to ask for now, whether or not a match was found, so a page does not ask
    // again. Plain optional for the same reason as above.
    officialMatchCheckedAt: z.string().datetime().nullable().optional(),
    // When the user marked this record a favorite; null when they have not.
    // A favorite belongs to the saved relationship, whichever list it is in,
    // and disappears with the record rather than outliving it.
    favoritedAt: z.string().datetime().nullable(),
    // The user's own 1 to 5 star rating of this record, or null when unrated.
    // Private to the user, like notes. Plain optional so a response frozen
    // before it existed still round-trips (ADR-0022); the server always sends it.
    rating: LibraryRatingSchema.nullable().optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

/**
 * One page of saved records. `nextCursor` continues the same `list`/`q`/
 * `sort` from where this page ended and is null on the last page; a caller
 * that wants every matching record follows it until then, which is what
 * `GET /library/export` does server-side.
 */
export const GetLibraryResponseSchema = z
  .object({
    list: LibraryListSchema,
    items: z.array(LibraryItemResultSchema).max(LIBRARY_PAGE_SIZE_MAX),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const GetFavoritesResponseSchema = z
  .object({
    items: z.array(LibraryItemResultSchema).max(LIBRARY_PAGE_SIZE_MAX),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const AddLibraryItemSchema = z
  .object({
    releaseId: z.string().uuid(),
    list: LibraryListSchema,
    notes: z.string().trim().max(2_000).nullable(),
  })
  .strict();

export const UpdateLibraryItemSchema = z
  .object({
    list: LibraryListSchema.optional(),
    notes: z.string().trim().max(2_000).nullable().optional(),
    // Favorite/unfavorite is idempotent by identity: `true` on an already
    // favorited record keeps its original `favoritedAt`, and `false` on an
    // unfavorited one is a no-op, so a double-tap converges either way.
    favorite: z.boolean().optional(),
    // Rate (1 to 5) or clear (`null`) the record. Idempotent by value: sending
    // the rating a record already has changes nothing, and `null` on an
    // unrated record is a no-op. Omit it to leave the rating alone.
    rating: LibraryRatingSchema.nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.list === undefined &&
      value.notes === undefined &&
      value.favorite === undefined &&
      value.rating === undefined
    ) {
      context.addIssue({
        code: "custom",
        message: "At least one library item field must be provided.",
      });
    }
  });

export const UpdateLibraryItemResponseSchema = LibraryItemResultSchema;

/** Records one request may look up; bounds the provider calls a page view can cause. */
export const MAX_OFFICIAL_MATCH_BATCH = 12;

/**
 * Looks up official matches for records that have not been checked. Only
 * records the caller owns and that are still unchecked are touched, so
 * repeating a request is harmless.
 */
export const ResolveOfficialMatchesRequestSchema = z
  .object({
    itemIds: z.array(z.string().uuid()).min(1).max(MAX_OFFICIAL_MATCH_BATCH),
  })
  .strict();

/**
 * `items` holds the records this request looked at, as they now read.
 * `discoveryAvailable` is false when the deployment has no discovery provider,
 * in which case nothing was checked and the caller should not ask again soon.
 */
export const ResolveOfficialMatchesResponseSchema = z
  .object({
    items: z.array(LibraryItemResultSchema).max(MAX_OFFICIAL_MATCH_BATCH),
    discoveryAvailable: z.boolean(),
  })
  .strict();

export const DeleteLibraryItemResponseSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

/** Spotify albums one `GET /library/spotify-albums` may ask about: a results page. */
export const MAX_SAVED_ALBUM_LOOKUP = 50;

/**
 * Which of these Spotify albums the caller has already saved. The browser sends
 * `?ids=<id>,<id>` for the albums on screen; the schema validates the split list.
 */
export const SavedSpotifyAlbumsQuerySchema = z
  .object({
    ids: z.array(DiscoveryIdSchema).min(1).max(MAX_SAVED_ALBUM_LOOKUP),
  })
  .strict();

/**
 * One row per saved record. A Spotify album with no row has not been saved; one
 * with several rows has more than one pressing saved. `copyCount` lets a caller
 * say what removing a record takes with it.
 */
export const SavedSpotifyAlbumsResponseSchema = z
  .object({
    saved: z
      .array(
        z
          .object({
            spotifyAlbumId: DiscoveryIdSchema,
            itemId: z.string().uuid(),
            list: LibraryListSchema,
            copyCount: z.number().int().min(0),
          })
          .strict(),
      )
      .max(250),
  })
  .strict();

/**
 * Most albums one user may have rated directly (ADR-0038). A rating is private
 * to its owner, but the table that holds it should not grow without bound
 * because a script rated 22-character strings.
 */
export const MAX_ALBUM_RATINGS_PER_USER = 10_000;

/**
 * Rates a Spotify album, saved or not (ADR-0038): `PUT /ratings/spotify-albums/
 * {albumId}`. The rating is the user's own, one per album however many
 * pressings they hold. `null` clears it; sending the stored value again changes
 * nothing, so the request is idempotent by value.
 */
export const SetSpotifyAlbumRatingSchema = z
  .object({ rating: LibraryRatingSchema.nullable() })
  .strict();

export const SpotifyAlbumRatingResponseSchema = z
  .object({
    spotifyAlbumId: DiscoveryIdSchema,
    rating: LibraryRatingSchema.nullable(),
  })
  .strict();

/**
 * The ratings the caller has given these Spotify albums. The browser sends
 * `?ids=<id>,<id>` for the albums on screen; the schema validates the split
 * list.
 */
export const SpotifyAlbumRatingsQuerySchema = z
  .object({
    ids: z.array(DiscoveryIdSchema).min(1).max(MAX_SAVED_ALBUM_LOOKUP),
  })
  .strict();

/** Only rated albums are listed; an album that is absent has no rating. */
export const SpotifyAlbumRatingsResponseSchema = z
  .object({
    ratings: z
      .array(
        z
          .object({
            spotifyAlbumId: DiscoveryIdSchema,
            rating: LibraryRatingSchema,
          })
          .strict(),
      )
      .max(MAX_SAVED_ALBUM_LOOKUP),
  })
  .strict();

export type SetSpotifyAlbumRating = z.infer<typeof SetSpotifyAlbumRatingSchema>;
export type SpotifyAlbumRatingResponse = z.infer<
  typeof SpotifyAlbumRatingResponseSchema
>;
export type SpotifyAlbumRatingsResponse = z.infer<
  typeof SpotifyAlbumRatingsResponseSchema
>;
export type AddLibraryItem = z.infer<typeof AddLibraryItemSchema>;
export type UpdateLibraryItem = z.infer<typeof UpdateLibraryItemSchema>;
export type UpdateLibraryItemResponse = z.infer<
  typeof UpdateLibraryItemResponseSchema
>;
export type DeleteLibraryItemResponse = z.infer<
  typeof DeleteLibraryItemResponseSchema
>;
export type SavedSpotifyAlbumsQuery = z.infer<
  typeof SavedSpotifyAlbumsQuerySchema
>;
export type SavedSpotifyAlbumsResponse = z.infer<
  typeof SavedSpotifyAlbumsResponseSchema
>;
export type SavedSpotifyAlbum = SavedSpotifyAlbumsResponse["saved"][number];
export type RecordCondition = z.infer<typeof RecordConditionSchema>;
export type CopyDetailsInput = z.infer<typeof CopyDetailsInputSchema>;
export type LibraryCopy = z.infer<typeof LibraryCopySchema>;
export type CreateLibraryCopy = z.infer<typeof CreateLibraryCopySchema>;
export type UpdateLibraryCopy = z.infer<typeof UpdateLibraryCopySchema>;
export type ConfirmScanRequest = z.infer<typeof ConfirmScanRequestSchema>;
export type ConfirmedRelease = z.infer<typeof ConfirmedReleaseSchema>;
export type ScanConfirmationSummary = z.infer<
  typeof ScanConfirmationSummarySchema
>;
export type ConfirmScanResponse = z.infer<typeof ConfirmScanResponseSchema>;
export type LibraryCoverImage = z.infer<typeof LibraryCoverImageSchema>;
export type OfficialMatch = z.infer<typeof OfficialMatchSchema>;
export type ResolveOfficialMatchesRequest = z.infer<
  typeof ResolveOfficialMatchesRequestSchema
>;
export type ResolveOfficialMatchesResponse = z.infer<
  typeof ResolveOfficialMatchesResponseSchema
>;
export type LibraryItemResult = z.infer<typeof LibraryItemResultSchema>;
export type GetLibraryResponse = z.infer<typeof GetLibraryResponseSchema>;
export type GetFavoritesResponse = z.infer<typeof GetFavoritesResponseSchema>;
export type PlaceLibraryRelease = z.infer<typeof PlaceLibraryReleaseSchema>;
export type PlaceLibraryReleaseResponse = z.infer<
  typeof PlaceLibraryReleaseResponseSchema
>;
