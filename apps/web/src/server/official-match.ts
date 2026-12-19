import {
  isDiscoveryProviderError,
  type DiscoveryProvider,
} from "@vinylhound/catalog";
import {
  MAX_OFFICIAL_MATCH_BATCH,
  type DiscoveryAlbum,
  type LibraryItemResult,
  type OfficialMatch,
  type ResolveOfficialMatchesResponse,
} from "@vinylhound/contracts";
import {
  getLibraryItemsByIdForUser,
  setLibraryItemOfficialMatch,
} from "@vinylhound/database";
import { pickOfficialAlbumMatch } from "@vinylhound/domain";

import type { ServerContext } from "./context";

/** Provider calls in flight at once for one request. */
const LOOKUP_CONCURRENCY = 4;
const SEARCH_RESULT_LIMIT = 10;

/** Thrown for a lookup that failed in a way a later attempt may fix. */
export class OfficialMatchUnavailableError extends Error {
  constructor(
    readonly category: "not_configured" | "other",
    cause?: unknown,
  ) {
    super("The official match lookup is unavailable right now.", { cause });
    this.name = "OfficialMatchUnavailableError";
  }
}

export function toOfficialMatch(
  album: Pick<DiscoveryAlbum, "id" | "coverUrl" | "externalUrl">,
  matchedAt: Date,
): OfficialMatch | null {
  // The cover is the point of a match; an album without one changes nothing.
  if (!album.coverUrl) return null;
  return {
    provider: "spotify",
    albumId: album.id,
    coverUrl: album.coverUrl,
    sourceUrl: album.externalUrl,
    matchedAt: matchedAt.toISOString(),
  };
}

/**
 * Finds the official album for one saved record, or null when there is none.
 *
 * - A record already saved from Discover names its Spotify album, so that
 *   exact album is read: no guessing.
 * - Anything else (a scanned record carries no catalog ID) is searched for by
 *   artist and title, and accepted only when both agree (see
 *   `pickOfficialAlbumMatch`). A scan whose title was garbled finds nothing and
 *   keeps the user's photo.
 *
 * Null means "looked, nothing there" and is worth remembering. A failure that
 * a later attempt could fix (provider down, rate limited, not configured)
 * throws {@link OfficialMatchUnavailableError} instead, so it is retried
 * rather than remembered as "no match".
 */
export async function lookupOfficialMatch(
  discovery: DiscoveryProvider,
  userId: string,
  item: Pick<LibraryItemResult, "release">,
  now: Date = new Date(),
): Promise<OfficialMatch | null> {
  const { release } = item;
  try {
    if (release.catalogReference?.provider === "spotify") {
      const album = await discovery.getAlbum({
        albumId: release.catalogReference.releaseGroupId,
        userId,
      });
      return toOfficialMatch(album, now);
    }

    const results = await discovery.search({
      query: `${release.artist} ${release.title}`.slice(0, 200),
      type: "album",
      limit: SEARCH_RESULT_LIMIT,
      userId,
    });
    const album = pickOfficialAlbumMatch(
      { artist: release.artist, title: release.title },
      results.albums,
    );
    return album ? toOfficialMatch(album, now) : null;
  } catch (error) {
    if (isDiscoveryProviderError(error)) {
      if (error.category === "not_found") return null;
      throw new OfficialMatchUnavailableError(
        error.category === "not_configured" ? "not_configured" : "other",
        error,
      );
    }
    throw new OfficialMatchUnavailableError("other", error);
  }
}

/**
 * Looks up official matches for the given saved records that have not been
 * checked yet, and records each outcome. Bounded on purpose: the caller is a
 * page view, so a request touches at most {@link MAX_OFFICIAL_MATCH_BATCH}
 * records, a few at a time, and one record's failure never costs the others.
 *
 * Records the user does not own, and ones already checked (including ones the
 * user cleared), are ignored, so calling this again is harmless.
 */
export async function resolveUncheckedOfficialMatches(
  context: Pick<ServerContext, "database" | "discovery">,
  userId: string,
  itemIds: readonly string[],
): Promise<ResolveOfficialMatchesResponse> {
  if (!context.discovery) return { items: [], discoveryAvailable: false };
  // Bound after the check: narrowing does not reach into `worker` below.
  const discovery: DiscoveryProvider = context.discovery;

  const found = await getLibraryItemsByIdForUser(
    context.database.core,
    context.database.scan,
    { userId, itemIds: itemIds.slice(0, MAX_OFFICIAL_MATCH_BATCH) },
  );
  const queue = itemIds
    .map((id) => found.get(id))
    .filter(
      (item): item is LibraryItemResult =>
        item !== undefined && !item.officialMatchCheckedAt,
    );

  const resolved = new Map<string, LibraryItemResult>();
  let discoveryAvailable = true;
  let stopped = false;

  async function worker() {
    for (let item = queue.shift(); item; item = queue.shift()) {
      if (stopped) return;
      try {
        const match = await lookupOfficialMatch(discovery, userId, item);
        resolved.set(
          item.id,
          await setLibraryItemOfficialMatch(
            context.database.core,
            context.database.scan,
            { userId, itemId: item.id, match, mode: "if_unchecked" },
          ),
        );
      } catch (error) {
        if (error instanceof OfficialMatchUnavailableError) {
          // Leave the record unchecked so it is tried again later. A missing
          // provider or a rate limit would fail every remaining record the
          // same way, so stop instead of hammering it.
          if (error.category === "not_configured") discoveryAvailable = false;
          stopped = true;
          return;
        }
        throw error;
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(LOOKUP_CONCURRENCY, queue.length) }, worker),
  );
  return {
    items: itemIds.flatMap((id) => resolved.get(id) ?? []),
    discoveryAvailable,
  };
}
