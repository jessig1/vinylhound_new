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
  getLibraryItemForUser,
  getLibraryItemsByIdForUser,
  linkAlbumToSpotifyAlbum,
  recordOfficialLookupMiss,
  setLibraryItemOfficialUnlinked,
} from "@vinylhound/database";
import { pickOfficialAlbumMatch } from "@vinylhound/domain";

import type { ServerContext } from "./context";

/** Provider calls in flight at once for one request. */
const LOOKUP_CONCURRENCY = 4;
const SEARCH_RESULT_LIMIT = 10;
/**
 * Albums one resolve request may have fetched from the provider into the shared
 * cache: one batch request's worth. The client works through a grid in
 * {@link MAX_OFFICIAL_MATCH_BATCH}-record steps, so this covers a whole step.
 */
const RESOLVE_FETCH_BUDGET = 20;
/** A resolve is not on the render path, so it may wait for a slow provider. */
const RESOLVE_HYDRATION_TIMEOUT_MS = 15_000;
/**
 * How long a page render waits on the cache before showing the user's photos
 * and leaving the covers to the client. A render must never be held up by a
 * slow Spotify.
 */
const PAGE_HYDRATION_TIMEOUT_MS = 2_000;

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
 * Finds the Spotify album a saved record is, or null when it cannot be shown
 * to be one. The answer is written to the shared album, so everyone with it
 * sees the same link: it is only ever a name-verified one.
 *
 * - A record saved from Discover, or reviewed against a Spotify result, names
 *   its album. That album is read and still has to agree with the record by
 *   name (`pickOfficialAlbumMatch`): the reference came from a client, and a
 *   shared link must not take its word.
 * - Anything else, or a reference that does not check out, is searched for by
 *   artist and title and accepted only when both agree. A scan whose title was
 *   garbled finds nothing and stays a custom entry.
 *
 * Null means "looked, nothing there" and is worth remembering. A failure that
 * a later attempt could fix (provider down, rate limited, not configured)
 * throws {@link OfficialMatchUnavailableError} instead, so it is retried
 * rather than remembered as "no match".
 */
export async function lookupOfficialAlbum(
  discovery: DiscoveryProvider,
  userId: string,
  item: Pick<LibraryItemResult, "release">,
): Promise<DiscoveryAlbum | null> {
  const { release } = item;
  const wanted = { artist: release.artist, title: release.title };
  try {
    if (release.catalogReference?.provider === "spotify") {
      try {
        const album = await discovery.getAlbum({
          albumId: release.catalogReference.releaseGroupId,
          userId,
        });
        const verified = pickOfficialAlbumMatch(wanted, [album]);
        if (verified) return verified;
      } catch (error) {
        // An album the provider no longer has simply falls through to a search.
        if (!isDiscoveryProviderError(error) || error.category !== "not_found")
          throw error;
      }
    }

    const results = await discovery.search({
      query: `${release.artist} ${release.title}`.slice(0, 200),
      type: "album",
      limit: SEARCH_RESULT_LIMIT,
      userId,
    });
    return pickOfficialAlbumMatch(wanted, results.albums);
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

const TIMED_OUT = Symbol("timed-out");

async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface HydrateOptions {
  /** Most albums this call may fetch from the provider; 0 reads the cache only. */
  maxFetches: number;
  timeoutMs: number;
  now?: Date;
}

/**
 * Fills in `officialMatch` (cover and Spotify page) for records linked to a
 * Spotify album, from the cache every user shares. The database holds only the
 * link (ADR-0037), so this is where a cover comes from.
 *
 * It never fails a page: a cold cache, a slow or failing provider and a
 * deployment with no discovery all leave the record exactly as it was, still
 * "unchecked", so the user's photo shows and the client fills the cover in
 * later. Only an album the provider says no longer exists, or one with no
 * cover, is settled with no match, so nobody asks again.
 */
export async function hydrateOfficialMatches(
  context: Pick<ServerContext, "discovery">,
  userId: string,
  items: readonly LibraryItemResult[],
  options: HydrateOptions,
): Promise<{ items: LibraryItemResult[]; discoveryAvailable: boolean }> {
  const unchanged = (discoveryAvailable: boolean) => ({
    items: [...items],
    discoveryAvailable,
  });
  const { discovery } = context;
  if (!discovery) return unchanged(false);

  const albumIds = [
    ...new Set(
      items.flatMap((item) =>
        item.officialAlbumId && !item.officialMatch
          ? [item.officialAlbumId]
          : [],
      ),
    ),
  ];
  if (!albumIds.length) return unchanged(true);

  let summaries;
  try {
    summaries = await withTimeout(
      discovery.getAlbumSummaries({
        albumIds,
        maxFetches: options.maxFetches,
        userId,
      }),
      options.timeoutMs,
    );
  } catch (error) {
    if (!isDiscoveryProviderError(error)) throw error;
    return unchanged(error.category !== "not_configured");
  }
  if (summaries === TIMED_OUT) return unchanged(true);

  const found = new Map(summaries.albums.map((album) => [album.id, album]));
  const missing = new Set(summaries.missingIds);
  const settledAt = options.now ?? new Date();

  return {
    items: items.map((item) => {
      const albumId = item.officialAlbumId;
      if (!albumId || item.officialMatch) return item;
      const album = found.get(albumId);
      if (album) {
        return {
          ...item,
          officialMatch: toOfficialMatch(album, settledAt),
          officialMatchCheckedAt: settledAt.toISOString(),
        };
      }
      if (missing.has(albumId)) {
        return {
          ...item,
          officialMatch: null,
          officialMatchCheckedAt: settledAt.toISOString(),
        };
      }
      return item;
    }),
    discoveryAvailable: true,
  };
}

/**
 * What a server-rendered page or a library response runs its records through
 * before showing them: warm covers from the shared cache, no waiting on the
 * provider. Cold ones come in through the client resolver.
 */
export async function withOfficialMatches(
  context: Pick<ServerContext, "discovery">,
  userId: string,
  items: readonly LibraryItemResult[],
): Promise<LibraryItemResult[]> {
  const { items: hydrated } = await hydrateOfficialMatches(
    context,
    userId,
    items,
    { maxFetches: 0, timeoutMs: PAGE_HYDRATION_TIMEOUT_MS },
  );
  return hydrated;
}

/** {@link withOfficialMatches} for the records inside a playlist's entries. */
export async function withPlaylistOfficialMatches<
  T extends { entries: { item: LibraryItemResult }[] },
>(
  context: Pick<ServerContext, "discovery">,
  userId: string,
  playlist: T,
): Promise<T> {
  const items = await withOfficialMatches(
    context,
    userId,
    playlist.entries.map((entry) => entry.item),
  );
  return {
    ...playlist,
    entries: playlist.entries.map((entry, index) => ({
      ...entry,
      item: items[index] ?? entry.item,
    })),
  };
}

/**
 * Links the albums behind the given saved records to their official Spotify
 * album, and fills in their covers. Bounded on purpose: the caller is a page
 * view, so a request touches at most {@link MAX_OFFICIAL_MATCH_BATCH} records,
 * a few at a time, and one album's failure never costs the others.
 *
 * The lookup is per album, not per record, and its answer is shared:
 *
 * - An album already linked costs no provider search, whoever linked it. The
 *   second user to save an album gets its official cover for the price of a
 *   cache read.
 * - An album someone looked up recently and found nothing for is not looked up
 *   again until the memo ages out.
 * - A provider that is down, rate limited or unconfigured leaves the album
 *   unchecked so it is tried again later, and the request stops at the first
 *   such failure.
 *
 * Records the user does not own, and ones with nothing left to ask (including
 * ones the user hid the official album for), are ignored, so calling this
 * again is harmless. The response holds the records this request settled.
 */
export async function resolveUncheckedOfficialMatches(
  context: Pick<ServerContext, "database" | "discovery">,
  userId: string,
  itemIds: readonly string[],
): Promise<ResolveOfficialMatchesResponse> {
  if (!context.discovery) return { items: [], discoveryAvailable: false };
  // Bound after the check: narrowing does not reach into `worker` below.
  const discovery: DiscoveryProvider = context.discovery;
  const requestedIds = itemIds.slice(0, MAX_OFFICIAL_MATCH_BATCH);

  async function readRequested() {
    const found = await getLibraryItemsByIdForUser(
      context.database.core,
      context.database.scan,
      { userId, itemIds: requestedIds },
    );
    return requestedIds.flatMap((id) => found.get(id) ?? []);
  }

  const before = await readRequested();

  // One lookup per album that is unlinked and has nothing fresh to say.
  const due = new Map<string, LibraryItemResult>();
  for (const item of before) {
    if (
      item.albumId &&
      !item.officialAlbumId &&
      !item.officialMatchCheckedAt &&
      !due.has(item.albumId)
    ) {
      due.set(item.albumId, item);
    }
  }

  let discoveryAvailable = true;
  let stopped = false;
  const queue = [...due];

  async function worker() {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (stopped) return;
      const [albumId, item] = next;
      try {
        const album = await lookupOfficialAlbum(discovery, userId, item);
        if (album) {
          await linkAlbumToSpotifyAlbum(context.database.core, {
            albumId,
            spotifyAlbumId: album.id,
          });
        } else {
          await recordOfficialLookupMiss(context.database.core, { albumId });
        }
      } catch (error) {
        if (error instanceof OfficialMatchUnavailableError) {
          // Leave the album unchecked so it is tried again later. A missing
          // provider or a rate limit would fail every remaining album the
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

  // Read back: the lookups above (and other users' since this request began)
  // changed which records are linked.
  const hydration = await hydrateOfficialMatches(
    context,
    userId,
    await readRequested(),
    {
      maxFetches: RESOLVE_FETCH_BUDGET,
      timeoutMs: RESOLVE_HYDRATION_TIMEOUT_MS,
    },
  );
  if (!hydration.discoveryAvailable) discoveryAvailable = false;

  const askedAbout = new Set(
    before
      .filter((item) => !item.officialMatchCheckedAt)
      .map((item) => item.id),
  );
  return {
    items: hydration.items.filter(
      (item) => askedAbout.has(item.id) && item.officialMatchCheckedAt,
    ),
    discoveryAvailable,
  };
}

/**
 * "Look again" for one record: restores an official album the user hid, and
 * where the album has no link yet looks it up now, ignoring the shared "found
 * nothing" memo. Unlike the automatic lookup this one lets the failure reach
 * the user, who asked for it and is waiting on the answer.
 */
export async function lookAgainForOfficialAlbum(
  context: Pick<ServerContext, "database" | "discovery">,
  discovery: DiscoveryProvider,
  userId: string,
  itemId: string,
): Promise<LibraryItemResult> {
  const { core, scan } = context.database;
  const restored = await setLibraryItemOfficialUnlinked(core, scan, {
    userId,
    itemId,
    unlinked: false,
  });

  let current = restored;
  if (restored.albumId && !restored.officialAlbumId) {
    const album = await lookupOfficialAlbum(discovery, userId, restored);
    if (album) {
      await linkAlbumToSpotifyAlbum(core, {
        albumId: restored.albumId,
        spotifyAlbumId: album.id,
      });
    } else {
      await recordOfficialLookupMiss(core, { albumId: restored.albumId });
    }
    current = await getLibraryItemForUser(core, scan, { userId, itemId });
  }

  const [hydrated] = (
    await hydrateOfficialMatches(context, userId, [current], {
      maxFetches: RESOLVE_FETCH_BUDGET,
      timeoutMs: RESOLVE_HYDRATION_TIMEOUT_MS,
    })
  ).items;
  return hydrated ?? current;
}
