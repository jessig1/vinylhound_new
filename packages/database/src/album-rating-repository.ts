import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { MAX_ALBUM_RATINGS_PER_USER } from "@vinylhound/contracts";
import { COMMUNITY_MIN_RATERS } from "@vinylhound/domain";

import type { CoreDatabase, CoreTransaction } from "./database.ts";
import { DatabaseCommandError } from "./scan-repository.ts";
import { albumRatings, albums, libraryItems, releases } from "./schema.ts";

/**
 * A user's own star rating of a Spotify album, saved to the library or not
 * (ADR-0038). The Spotify album ID is the key because it is the one identity a
 * Discover album has before it is saved; a saved record reads the same rating
 * through its shared album's verified link (`albums.spotify_album_id`,
 * ADR-0037), so every surface shows one number for one album.
 *
 * `null` clears the rating. The write is idempotent by value, so a retried
 * request leaves the same state.
 *
 * It runs inside the caller's transaction because a record's own rating update
 * writes through here too. Ratings the user left on records of this album
 * (migration 029, before the album had a verified link) are cleared in the same
 * transaction: the album rating is now the only one, and a stale record rating
 * must not reappear when this one is cleared.
 */
export async function writeSpotifyAlbumRating(
  transaction: CoreTransaction,
  input: {
    userId: string;
    spotifyAlbumId: string;
    rating: number | null;
    now: Date;
  },
): Promise<void> {
  // Serializes one user's rating writes so the capacity check cannot be raced
  // past by two concurrent requests, each seeing one free slot.
  await transaction.execute(
    sql`select pg_advisory_xact_lock(hashtext('album_ratings'), hashtext(${input.userId}))`,
  );

  const forThisAlbum = and(
    eq(albumRatings.userId, input.userId),
    eq(albumRatings.spotifyAlbumId, input.spotifyAlbumId),
  );

  if (input.rating === null) {
    await transaction.delete(albumRatings).where(forThisAlbum);
  } else {
    const [existing] = await transaction
      .select({ rating: albumRatings.rating })
      .from(albumRatings)
      .where(forThisAlbum)
      .limit(1);
    if (!existing) {
      const [total] = await transaction
        .select({ value: count() })
        .from(albumRatings)
        .where(eq(albumRatings.userId, input.userId));
      if (Number(total?.value ?? 0) >= MAX_ALBUM_RATINGS_PER_USER) {
        throw new DatabaseCommandError(
          "album_rating_limit",
          `You can rate up to ${MAX_ALBUM_RATINGS_PER_USER} albums. Clear a rating to make room.`,
        );
      }
    }

    await transaction
      .insert(albumRatings)
      .values({
        userId: input.userId,
        spotifyAlbumId: input.spotifyAlbumId,
        rating: input.rating,
        createdAt: input.now,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: [albumRatings.userId, albumRatings.spotifyAlbumId],
        set: { rating: input.rating, updatedAt: input.now },
      });
  }

  // A record whose owner hid its official album reads as a custom entry
  // (ADR-0036) and keeps its own rating, so it is left alone.
  await transaction
    .update(libraryItems)
    .set({ rating: null })
    .where(
      and(
        eq(libraryItems.userId, input.userId),
        isNotNull(libraryItems.rating),
        isNull(libraryItems.officialUnlinkedAt),
        inArray(
          libraryItems.releaseId,
          transaction
            .select({ id: releases.id })
            .from(releases)
            .innerJoin(albums, eq(albums.id, releases.albumId))
            .where(eq(albums.spotifyAlbumId, input.spotifyAlbumId)),
        ),
      ),
    );
}

/** Rates, or with `null` clears, one Spotify album for the user. */
export async function setSpotifyAlbumRating(
  db: CoreDatabase,
  input: { userId: string; spotifyAlbumId: string; rating: number | null },
): Promise<{ spotifyAlbumId: string; rating: number | null }> {
  await db.transaction((transaction) =>
    writeSpotifyAlbumRating(transaction, { ...input, now: new Date() }),
  );
  return { spotifyAlbumId: input.spotifyAlbumId, rating: input.rating };
}

/** One of the user's own ratings of a Spotify album, and when they last changed it. */
export interface UserAlbumRating {
  spotifyAlbumId: string;
  rating: number;
  ratedAt: Date;
}

/**
 * The user's ratings, optionally narrowed to some Spotify albums. An album with
 * no album-level rating falls back to a rating kept on one of the user's records
 * of it (a record rated before the album had a verified link), so this agrees
 * with what the same record shows in the library. Only the caller's own rows are
 * read, and no Spotify call is made.
 */
async function selectUserRatings(
  db: Pick<CoreDatabase, "select">,
  userId: string,
  spotifyAlbumIds?: readonly string[],
): Promise<UserAlbumRating[]> {
  const [direct, onRecords] = await Promise.all([
    db
      .select({
        spotifyAlbumId: albumRatings.spotifyAlbumId,
        rating: albumRatings.rating,
        ratedAt: albumRatings.updatedAt,
      })
      .from(albumRatings)
      .where(
        and(
          eq(albumRatings.userId, userId),
          spotifyAlbumIds
            ? inArray(albumRatings.spotifyAlbumId, [...spotifyAlbumIds])
            : undefined,
        ),
      ),
    db
      .select({
        spotifyAlbumId: albums.spotifyAlbumId,
        rating: libraryItems.rating,
        ratedAt: libraryItems.updatedAt,
      })
      .from(libraryItems)
      .innerJoin(releases, eq(releases.id, libraryItems.releaseId))
      .innerJoin(albums, eq(albums.id, releases.albumId))
      .where(
        and(
          eq(libraryItems.userId, userId),
          isNotNull(libraryItems.rating),
          isNull(libraryItems.officialUnlinkedAt),
          spotifyAlbumIds
            ? inArray(albums.spotifyAlbumId, [...spotifyAlbumIds])
            : isNotNull(albums.spotifyAlbumId),
        ),
      )
      .orderBy(libraryItems.updatedAt),
  ]);

  const ratings = new Map<string, UserAlbumRating>();
  // Record-level first so the album-level rating, written second, wins; among
  // records the most recently changed (ordered last) wins.
  for (const row of onRecords) {
    if (row.spotifyAlbumId && row.rating !== null) {
      ratings.set(row.spotifyAlbumId, {
        spotifyAlbumId: row.spotifyAlbumId,
        rating: row.rating,
        ratedAt: row.ratedAt,
      });
    }
  }
  for (const row of direct) ratings.set(row.spotifyAlbumId, row);
  return [...ratings.values()];
}

/**
 * The user's ratings among the given Spotify albums, so a page of search
 * results or an artist's discography can show each card's stars from one read.
 * Only rated albums are returned.
 */
export async function listSpotifyAlbumRatingsForUser(
  db: Pick<CoreDatabase, "select">,
  input: { userId: string; spotifyAlbumIds: readonly string[] },
): Promise<Array<{ spotifyAlbumId: string; rating: number }>> {
  const spotifyAlbumIds = [...new Set(input.spotifyAlbumIds)];
  if (!spotifyAlbumIds.length) return [];
  const rows = await selectUserRatings(db, input.userId, spotifyAlbumIds);
  return rows.map(({ spotifyAlbumId, rating }) => ({ spotifyAlbumId, rating }));
}

/**
 * Every Spotify album the user has rated, for Discover (ADR-0039):
 * its summary, its best-rated albums and the artists those point to. Bounded by
 * `MAX_ALBUM_RATINGS_PER_USER` plus the records they hold.
 */
export async function listAllSpotifyAlbumRatingsForUser(
  db: Pick<CoreDatabase, "select">,
  input: { userId: string },
): Promise<UserAlbumRating[]> {
  return selectUserRatings(db, input.userId);
}

/** What everyone together thinks of one album: an average and how many rated it. */
export interface CommunityAlbumRating {
  spotifyAlbumId: string;
  average: number;
  count: number;
}

/**
 * The community's rating of each given album, for the albums that enough people
 * have rated to show (ADR-0039). Albums below `COMMUNITY_MIN_RATERS` are absent,
 * not listed with a low count: nothing about a small group's ratings is
 * returned, and no user is ever identified. Every user's rating counts, the
 * caller's own included. Ratings kept only on a record (never rated as an album)
 * do not count.
 */
export async function listCommunityRatings(
  db: Pick<CoreDatabase, "select">,
  input: { spotifyAlbumIds: readonly string[] },
): Promise<CommunityAlbumRating[]> {
  const spotifyAlbumIds = [...new Set(input.spotifyAlbumIds)];
  if (!spotifyAlbumIds.length) return [];
  return db
    .select({
      spotifyAlbumId: albumRatings.spotifyAlbumId,
      average: sql<number>`avg(${albumRatings.rating})::float8`,
      count: sql<number>`count(*)::int`,
    })
    .from(albumRatings)
    .where(inArray(albumRatings.spotifyAlbumId, spotifyAlbumIds))
    .groupBy(albumRatings.spotifyAlbumId)
    .having(sql`count(*) >= ${COMMUNITY_MIN_RATERS}`);
}

/**
 * The albums the community rates highest, best first, among those enough people
 * have rated to show. Ordered by a damped average (`communityScore`) so a few
 * perfect votes do not outrank many very good ones; the average and count
 * returned are the plain ones. The grouping is answered from
 * `album_ratings_spotify_album_id_idx`, and only the aggregate leaves the
 * database.
 */
export async function listTopCommunityAlbums(
  db: Pick<CoreDatabase, "execute">,
  input: { limit: number },
): Promise<CommunityAlbumRating[]> {
  const limit = Math.min(Math.max(Math.trunc(input.limit), 1), 100);
  const { rows } = await db.execute<{
    spotifyAlbumId: string;
    average: number;
    count: number;
  }>(sql`
    with stats as (
      select spotify_album_id, avg(rating)::float8 as average, count(*)::int as raters
      from core.album_ratings
      group by spotify_album_id
      having count(*) >= ${COMMUNITY_MIN_RATERS}
    ),
    prior as (
      select coalesce(avg(rating), 3)::float8 as mean from core.album_ratings
    )
    select stats.spotify_album_id as "spotifyAlbumId", stats.average, stats.raters as "count"
    from stats cross join prior
    order by
      (stats.raters::float8 / (stats.raters + ${COMMUNITY_MIN_RATERS})) * stats.average
        + (${COMMUNITY_MIN_RATERS}::float8 / (stats.raters + ${COMMUNITY_MIN_RATERS})) * prior.mean desc,
      stats.raters desc,
      stats.spotify_album_id
    limit ${limit}
  `);
  return rows.map((row) => ({
    spotifyAlbumId: row.spotifyAlbumId,
    average: Number(row.average),
    count: Number(row.count),
  }));
}
