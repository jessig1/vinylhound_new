import { communityScore, NEUTRAL_RATING } from "./ratings.ts";

/**
 * The pure rules behind album recommendations (ADR-0039): what a user's ratings
 * and saved albums say about their taste, and how well an album they do not have
 * fits it. Nothing here reads a database or a provider.
 */

/**
 * Saving an album without rating it is mild interest: worth something, but less
 * than a 4 (which counts 1), so one rating always outweighs one saved album.
 */
const SAVED_WEIGHT = 0.5;

/** How much each part of a score can contribute; together they make 1. */
const ARTIST_WEIGHT = 0.45;
const GENRE_WEIGHT = 0.35;
const COMMUNITY_WEIGHT = 0.2;

/** Genres of an album that are compared; its best matches speak for it. */
const GENRES_COMPARED = 3;

/** One album the user rated or saved. */
export interface TasteSignal {
  artistId: string;
  artistName: string;
  albumTitle: string;
  genres: readonly string[];
  /** `null` when the album is saved but not rated. */
  rating: number | null;
}

export interface ArtistTaste {
  artistId: string;
  artistName: string;
  score: number;
  /** The album that best explains the liking: highest rated, else a saved one. */
  because: { albumTitle: string; rating: number | null };
}

export interface TasteProfile {
  /** Artists the user likes, best first. */
  artists: ArtistTaste[];
  /** Artists whose albums the user rated below 3 on balance; never suggested. */
  dislikedArtistIds: ReadonlySet<string>;
  /** Genres the user likes, best first, as the provider wrote them. */
  genres: string[];
  /** Lowercased genre to liking, from -1 to 1 (1 is the favorite genre). */
  genreScores: ReadonlyMap<string, number>;
}

/**
 * Reads a taste out of ratings and saved albums. A 5 counts +2, a 4 counts +1, a
 * 3 nothing, a 2 and a 1 count against, and a saved album with no rating counts
 * a little. The same weight goes to the album's artist and to each of its
 * genres, so a disliked album lowers its genres too.
 */
export function buildTasteProfile(
  signals: readonly TasteSignal[],
): TasteProfile {
  const artists = new Map<string, ArtistTaste>();
  const genres = new Map<string, { genre: string; score: number }>();

  for (const signal of signals) {
    const weight =
      signal.rating === null ? SAVED_WEIGHT : signal.rating - NEUTRAL_RATING;

    const artist = artists.get(signal.artistId);
    if (!artist) {
      artists.set(signal.artistId, {
        artistId: signal.artistId,
        artistName: signal.artistName,
        score: weight,
        because: { albumTitle: signal.albumTitle, rating: signal.rating },
      });
    } else {
      artist.score += weight;
      if ((signal.rating ?? 0) > (artist.because.rating ?? 0)) {
        artist.because = {
          albumTitle: signal.albumTitle,
          rating: signal.rating,
        };
      }
    }

    for (const raw of new Set(signal.genres.map((genre) => genre.trim()))) {
      if (!raw) continue;
      const key = raw.toLowerCase();
      const entry = genres.get(key) ?? { genre: raw, score: 0 };
      entry.score += weight;
      genres.set(key, entry);
    }
  }

  const strongest = Math.max(
    ...[...genres.values()].map((entry) => Math.abs(entry.score)),
    Number.MIN_VALUE,
  );
  const all = [...artists.values()];
  return {
    artists: all
      .filter((artist) => artist.score > 0)
      .sort(
        (a, b) => b.score - a.score || a.artistName.localeCompare(b.artistName),
      ),
    dislikedArtistIds: new Set(
      all.filter((artist) => artist.score < 0).map((a) => a.artistId),
    ),
    // Equal genres keep the order they were met in: the provider lists an
    // artist's most characteristic genre first.
    genres: [...genres.values()]
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.genre),
    genreScores: new Map(
      [...genres].map(([key, entry]) => [key, entry.score / strongest]),
    ),
  };
}

/** How well some genres fit the taste, from -1 to 1; 0 when nothing is known. */
export function genreMatch(
  profile: Pick<TasteProfile, "genreScores">,
  genres: readonly string[],
): number {
  if (!genres.length) return 0;
  const best = genres
    .map((genre) => profile.genreScores.get(genre.trim().toLowerCase()) ?? 0)
    .sort((a, b) => b - a)
    .slice(0, GENRES_COMPARED);
  return best.reduce((total, score) => total + score, 0) / best.length;
}

export interface RecommendationCandidate {
  artistId: string | null;
  genres: readonly string[];
  /** Everyone's rating, given only when enough people rated it (ADR-0039). */
  community: { average: number; count: number } | null;
}

/**
 * How strongly to recommend an album, from its artist, its genres and what
 * everyone thinks of it. The community counts for least, is damped toward a
 * neutral 3 so a few votes move it little, and can lower a score as well as
 * raise it. `null` means do not recommend: the user dislikes the artist, or
 * nothing speaks for the album.
 */
export function scoreRecommendation(
  profile: TasteProfile,
  candidate: RecommendationCandidate,
): number | null {
  const { artistId, community } = candidate;
  if (artistId && profile.dislikedArtistIds.has(artistId)) return null;

  const strongest = profile.artists[0]?.score ?? 0;
  const liked = profile.artists.find((artist) => artist.artistId === artistId);
  const artist = liked && strongest > 0 ? liked.score / strongest : 0;
  const everyone = community
    ? (communityScore(community.average, community.count, NEUTRAL_RATING) -
        NEUTRAL_RATING) /
      2
    : 0;

  const score =
    ARTIST_WEIGHT * artist +
    GENRE_WEIGHT * genreMatch(profile, candidate.genres) +
    COMMUNITY_WEIGHT * everyone;
  return score > 0 ? score : null;
}

/**
 * The best of the scored albums without letting one artist fill the list: each
 * further album by an artist already chosen counts for less, and none gets more
 * than `perArtist`. Equal scores keep the order given.
 */
export function pickVaried<T>(
  scored: ReadonlyArray<{ item: T; artistId: string | null; score: number }>,
  { limit, perArtist = 3 }: { limit: number; perArtist?: number },
): T[] {
  const REPEAT_DECAY = 0.6;
  const left = [...scored];
  const taken = new Map<string, number>();
  const picked: T[] = [];
  while (picked.length < limit) {
    let best = -1;
    let bestScore = -Infinity;
    left.forEach(({ artistId, score }, index) => {
      const already = artistId ? (taken.get(artistId) ?? 0) : 0;
      if (already >= perArtist) return;
      const adjusted = score * REPEAT_DECAY ** already;
      if (adjusted > bestScore) {
        best = index;
        bestScore = adjusted;
      }
    });
    if (best < 0) break;
    const [chosen] = left.splice(best, 1);
    if (!chosen) break;
    picked.push(chosen.item);
    if (chosen.artistId) {
      taken.set(chosen.artistId, (taken.get(chosen.artistId) ?? 0) + 1);
    }
  }
  return picked;
}

const EDITION_WORDS =
  /\b(?:re-?master(?:ed)?|deluxe|editions?|anniversary|expanded|bonus|mono|stereo|re-?issue|versions?|re-?mix(?:ed)?|\d{4} mix)\b/i;

/**
 * A title with its edition notes removed, so "Abbey Road (Remastered)" and
 * "Abbey Road - Super Deluxe Edition" both read as "abbey road" and a reissue of
 * an album the user has is not offered as a new one. Notes that make it a
 * different record, such as "(Live)", are kept.
 */
export function editionKey(title: string): string {
  const stripped = title
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (whole, note: string) =>
      EDITION_WORDS.test(note) ? "" : whole,
    )
    .replace(/\s+[-–—]\s+([^-–—]*)$/, (whole, note: string) =>
      EDITION_WORDS.test(note) ? "" : whole,
    )
    .trim();
  return (stripped || title).toLowerCase().replace(/\s+/g, " ").trim();
}
