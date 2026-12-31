import { isDiscoveryProviderError } from "@vinylhound/catalog";
import type { DiscoveryAlbum } from "@vinylhound/contracts";
import {
  listAllSpotifyAlbumRatingsForUser,
  listCommunityRatings,
  listRecentSpotifyAlbumIdsForUser,
  listSavedSpotifyAlbumsForUser,
  listTopCommunityAlbums,
  type CommunityAlbumRating,
  type UserAlbumRating,
} from "@vinylhound/database";
import { summarizeRatings, type RatingSummary } from "@vinylhound/domain";

import type { ServerContext } from "./context";
import { recommend, type Recommendations } from "./recommendations";

/** Albums listed when "Your ratings" or "Community favorites" is opened. */
const LISTED_ALBUMS = 12;
/** Saved albums read as a sign of taste. */
const SAVED_SIGNALS = 40;
/** Most album IDs one saved-albums lookup is given. */
const LOOKUP_BATCH = 50;
/**
 * How long a list waits on Spotify to name its albums before showing them
 * without titles and covers.
 */
const NAMING_TIMEOUT_MS = 4_000;
/** Recommendations need several provider calls and stream in, so may wait longer. */
const RECOMMENDATIONS_TIMEOUT_MS = 12_000;

export interface RatingsOverview {
  summary: RatingSummary;
  /** Every album the viewer rated. */
  ratings: UserAlbumRating[];
  /** The viewer's best-rated albums, most recently rated first among equals. */
  yours: Array<{ spotifyAlbumId: string; rating: number }>;
  /** The community's favorites: averages and counts, never who (ADR-0039). */
  community: CommunityAlbumRating[];
  /** Community ratings for every listed album that has one to show. */
  communityById: Map<string, { average: number; count: number }>;
}

/**
 * What Discover says about ratings that needs only the database, so it is ready
 * with the page. The viewer's ratings and the community's averages are read
 * separately, and no one else's individual rating is ever part of it.
 */
export async function loadRatingsOverview(
  context: ServerContext,
  userId: string,
): Promise<RatingsOverview> {
  const { core } = context.database;
  const [ratings, community] = await Promise.all([
    listAllSpotifyAlbumRatingsForUser(core, { userId }),
    listTopCommunityAlbums(core, { limit: LISTED_ALBUMS }),
  ]);
  const yours = [...ratings]
    .sort(
      (a, b) =>
        b.rating - a.rating || b.ratedAt.getTime() - a.ratedAt.getTime(),
    )
    .slice(0, LISTED_ALBUMS);
  const ofYours = await listCommunityRatings(core, {
    spotifyAlbumIds: yours.map((entry) => entry.spotifyAlbumId),
  });
  return {
    summary: summarizeRatings(ratings.map((entry) => entry.rating)),
    ratings,
    yours,
    community,
    communityById: new Map(
      [...community, ...ofYours].map(({ spotifyAlbumId, average, count }) => [
        spotifyAlbumId,
        { average, count },
      ]),
    ),
  };
}

/** Titles, covers and genres for some albums, as far as Spotify answers in time. */
export async function nameAlbums(
  context: ServerContext,
  userId: string,
  albumIds: string[],
): Promise<{ albums: Map<string, DiscoveryAlbum>; unavailable: boolean }> {
  if (!albumIds.length) return { albums: new Map(), unavailable: false };
  if (!context.discovery) return { albums: new Map(), unavailable: true };
  try {
    const result = await withTimeout(
      context.discovery.getAlbumSummaries({
        albumIds,
        maxFetches: albumIds.length,
        includeGenres: true,
        userId,
      }),
      NAMING_TIMEOUT_MS,
    );
    if (result === TIMED_OUT) return { albums: new Map(), unavailable: true };
    return {
      albums: new Map(result.albums.map((album) => [album.id, album])),
      // Only a transient shortfall is worth a notice. An album Spotify does not
      // know (`missingIds`) is simply shown without a title.
      unavailable: result.pendingIds.length > 0,
    };
  } catch (error) {
    if (!isDiscoveryProviderError(error)) throw error;
    return { albums: new Map(), unavailable: true };
  }
}

export type RecommendationsResult =
  | { state: "unavailable"; reason: "not_configured" | "failed" }
  | { state: "loaded"; recommendations: Recommendations };

/**
 * Recommendations for the viewer (ADR-0039). Albums they rated or saved are never
 * recommended. Provider trouble becomes an `unavailable` result the page can
 * explain; anything else is a bug and throws.
 */
export async function loadRecommendations(
  context: ServerContext,
  userId: string,
  overview: Pick<RatingsOverview, "ratings" | "community">,
): Promise<RecommendationsResult> {
  const { discovery } = context;
  const { core } = context.database;
  if (!discovery) return { state: "unavailable", reason: "not_configured" };

  const rated = new Set(overview.ratings.map((entry) => entry.spotifyAlbumId));
  try {
    const savedAlbumIds = await listRecentSpotifyAlbumIdsForUser(core, {
      userId,
      limit: SAVED_SIGNALS,
    });
    const result = await withTimeout(
      recommend({
        discovery,
        userId,
        ratings: overview.ratings,
        savedAlbumIds,
        communityAlbumIds: overview.community.map((row) => row.spotifyAlbumId),
        communityRatings: async (ids) =>
          new Map(
            (await listCommunityRatings(core, { spotifyAlbumIds: ids })).map(
              ({ spotifyAlbumId, average, count }) => [
                spotifyAlbumId,
                { average, count },
              ],
            ),
          ),
        filterKnown: async (ids) => {
          const known = new Set(ids.filter((id) => rated.has(id)));
          for (let start = 0; start < ids.length; start += LOOKUP_BATCH) {
            const saved = await listSavedSpotifyAlbumsForUser(core, {
              userId,
              spotifyAlbumIds: ids.slice(start, start + LOOKUP_BATCH),
            });
            for (const row of saved) known.add(row.spotifyAlbumId);
          }
          return known;
        },
      }),
      RECOMMENDATIONS_TIMEOUT_MS,
    );
    if (result === TIMED_OUT) return { state: "unavailable", reason: "failed" };
    return { state: "loaded", recommendations: result };
  } catch (error) {
    if (!isDiscoveryProviderError(error)) throw error;
    return {
      state: "unavailable",
      reason: error.category === "not_configured" ? "not_configured" : "failed",
    };
  }
}

const TIMED_OUT = Symbol("timed out");

async function withTimeout<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
