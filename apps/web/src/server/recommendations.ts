import {
  isDiscoveryProviderError,
  type DiscoveryProvider,
} from "@vinylhound/catalog";
import type { DiscoveryAlbum, DiscoveryArtist } from "@vinylhound/contracts";
import {
  buildTasteProfile,
  editionKey,
  genreMatch,
  NEUTRAL_RATING,
  pickVaried,
  scoreRecommendation,
  type TasteProfile,
} from "@vinylhound/domain";

/** Rated and saved albums read to learn the user's taste. */
const MAX_SIGNALS = 40;
/** Of those, how many ratings may take before saved albums fill the rest. */
const MAX_RATED_SIGNALS = 30;
/** Liked artists whose other albums are considered. */
const LIKED_ARTISTS = 4;
/** Liked genres searched for artists the user does not know. */
const LIKED_GENRES = 3;
const ARTIST_SEARCH_LIMIT = 10;
const MAX_ARTISTS = 8;
/** New artists whose albums are considered, and how many albums of each. */
const NEW_ARTISTS = 4;
const ALBUMS_PER_NEW_ARTIST = 2;
const ALBUMS_PER_LIKED_ARTIST = 6;
const MAX_ALBUMS = 12;
/** Albums the page shows before "Show more"; one place is the community's. */
export const FIRST_ALBUMS = 6;

export interface CommunityRating {
  average: number;
  count: number;
}

export interface RecommendedAlbum {
  album: DiscoveryAlbum;
  /** What speaks for the album; at least one of these is set. */
  why: {
    /** The user likes this artist, because of this album of theirs. */
    artist: { albumTitle: string; rating: number | null } | null;
    /** Genres of the album the user likes, best first. */
    genres: string[];
    /** Everyone's rating, when enough people have rated it. */
    community: CommunityRating | null;
  };
}

export interface RecommendedArtist {
  artist: DiscoveryArtist;
  /** Genres of the artist the user likes, best first. */
  genres: string[];
}

export interface Recommendations {
  /** `needs_ratings`: nothing is known of the user's taste or the community's. */
  status: "ready" | "needs_ratings";
  albums: RecommendedAlbum[];
  artists: RecommendedArtist[];
}

export interface RecommendationInput {
  discovery: Pick<
    DiscoveryProvider,
    "getAlbumSummaries" | "getArtist" | "search"
  >;
  userId: string;
  ratings: ReadonlyArray<{ spotifyAlbumId: string; rating: number }>;
  /** Spotify albums the user saved, newest first. */
  savedAlbumIds: readonly string[];
  /** The albums the community rates highest. */
  communityAlbumIds: readonly string[];
  /** Everyone's rating of the given albums, where enough people rated them. */
  communityRatings: (ids: string[]) => Promise<Map<string, CommunityRating>>;
  /** Which of the given albums the user already rated or saved. */
  filterKnown: (ids: string[]) => Promise<Set<string>>;
}

/**
 * Albums and artists the user may like (ADR-0039).
 *
 * Taste is read from the albums the user rated and saved: which artists and
 * genres they favor or avoid. Candidates come from three places: other albums by
 * artists they like, albums by new artists in genres they like, and the
 * community's favorites. Each is scored on all three signals together, so an
 * album can be recommended for its genre and ranked higher for its community
 * rating. The community contributes only the anonymous averages anyone may see.
 *
 * Failing to read the user's own albums is thrown, so the page can say
 * recommendations are unavailable. Every later provider failure only costs the
 * candidates it would have found.
 */
export async function recommend(
  input: RecommendationInput,
): Promise<Recommendations> {
  const { discovery, userId } = input;
  const { profile, knownArtistIds, knownEditions } = await readTaste(input);

  const [liked, fresh, praised] = await Promise.all([
    Promise.all(
      profile.artists
        .slice(0, LIKED_ARTISTS)
        .map((artist) =>
          likedArtistAlbums(
            discovery,
            userId,
            artist.artistId,
            artist.artistName,
          ),
        ),
    ),
    findNewArtists(discovery, userId, profile, knownArtistIds),
    input.communityAlbumIds.length
      ? settle(() =>
          discovery.getAlbumSummaries({
            albumIds: input.communityAlbumIds,
            maxFetches: MAX_SIGNALS,
            includeGenres: true,
            userId,
          }),
        )
      : null,
  ]);
  const freshAlbums = await Promise.all(
    fresh.slice(0, NEW_ARTISTS).map(async ({ artist }) => {
      const albums = await searchArtistAlbums(
        discovery,
        userId,
        artist.id,
        artist.name,
      );
      return albums.slice(0, ALBUMS_PER_NEW_ARTIST);
    }),
  );

  // One entry per album, whatever editions and sources it was found through.
  const candidates = new Map<string, DiscoveryAlbum>();
  for (const album of [
    ...liked.flat(),
    ...freshAlbums.flat(),
    ...(praised?.albums ?? []),
  ]) {
    const key = editionOf(album);
    if (!candidates.has(key) && !knownEditions.has(key)) {
      candidates.set(key, album);
    }
  }
  const ids = [...candidates.values()].map((album) => album.id);
  const [known, community] = await Promise.all([
    ids.length ? input.filterKnown(ids) : new Set<string>(),
    ids.length
      ? input.communityRatings(ids)
      : new Map<string, CommunityRating>(),
  ]);

  const scored = [...candidates.values()].flatMap((album) => {
    if (known.has(album.id)) return [];
    const artistId = album.artistIds[0] ?? null;
    const rating = community.get(album.id) ?? null;
    const score = scoreRecommendation(profile, {
      artistId,
      genres: album.genres ?? [],
      community: rating,
    });
    if (score === null) return [];
    const artist = profile.artists.find(
      (candidate) => candidate.artistId === artistId,
    );
    return [
      {
        artistId,
        score,
        item: {
          album,
          why: {
            artist: artist?.because ?? null,
            genres: likedGenres(profile, album.genres ?? []),
            community: rating,
          },
        } satisfies RecommendedAlbum,
      },
    ];
  });

  const albums = withCommunityPick(
    pickVaried(scored, { limit: MAX_ALBUMS }),
    scored,
  );
  const tasteKnown = profile.artists.length > 0 || profile.genres.length > 0;
  return {
    status: tasteKnown || albums.length ? "ready" : "needs_ratings",
    albums,
    artists: fresh,
  };
}

/**
 * Makes sure one of the albums shown first is one the community rates well, when
 * such an album also fits the user's taste. While few people have rated an album
 * its community score is too small to outrank a good genre match, so without
 * this the community would rarely be seen to count.
 */
function withCommunityPick(
  picked: RecommendedAlbum[],
  scored: ReadonlyArray<{ item: RecommendedAlbum; score: number }>,
): RecommendedAlbum[] {
  const praised = ({ why }: RecommendedAlbum) =>
    (why.community?.average ?? 0) > NEUTRAL_RATING;
  const first = picked.slice(0, FIRST_ALBUMS);
  if (first.length < FIRST_ALBUMS || first.some(praised)) return picked;

  const [best] = scored
    .filter(
      ({ item }) =>
        praised(item) && (item.why.artist !== null || item.why.genres.length),
    )
    .sort((a, b) => b.score - a.score);
  if (!best) return picked;
  const others = picked.filter((entry) => entry !== best.item);
  others.splice(FIRST_ALBUMS - 1, 0, best.item);
  return others.slice(0, MAX_ALBUMS);
}

/** What the user's rated and saved albums say about them. */
async function readTaste({
  discovery,
  userId,
  ratings,
  savedAlbumIds,
}: RecommendationInput) {
  const ratingOf = new Map(
    ratings.map((entry) => [entry.spotifyAlbumId, entry.rating]),
  );
  // Strong opinions say the most, so they are read first when there are many.
  const rated = [...ratings]
    .sort(
      (a, b) =>
        Math.abs(b.rating - NEUTRAL_RATING) -
        Math.abs(a.rating - NEUTRAL_RATING),
    )
    .slice(0, MAX_RATED_SIGNALS)
    .map((entry) => entry.spotifyAlbumId);
  const saved = savedAlbumIds.filter((id) => !ratingOf.has(id));
  const albumIds = [...new Set([...rated, ...saved])].slice(0, MAX_SIGNALS);

  const summaries = albumIds.length
    ? await discovery.getAlbumSummaries({
        albumIds,
        maxFetches: MAX_SIGNALS,
        includeGenres: true,
        userId,
      })
    : { albums: [] };
  // In the order asked for, so equal likings resolve the same way every time.
  const byId = new Map(summaries.albums.map((album) => [album.id, album]));
  const albums = albumIds.flatMap((id) => byId.get(id) ?? []);

  return {
    profile: buildTasteProfile(
      albums.flatMap((album) => {
        const artistId = album.artistIds[0];
        // A compilation's artist is often "Various Artists", which is no taste.
        if (!artistId || album.albumType === "compilation") return [];
        return [
          {
            artistId,
            artistName: album.artist,
            albumTitle: album.title,
            genres: album.genres ?? [],
            rating: ratingOf.get(album.id) ?? null,
          },
        ];
      }),
    ),
    knownArtistIds: new Set(albums.flatMap((album) => album.artistIds)),
    knownEditions: new Set(albums.map(editionOf)),
  };
}

/** Artists new to the user who carry genres the user likes, best match first. */
async function findNewArtists(
  discovery: RecommendationInput["discovery"],
  userId: string,
  profile: TasteProfile,
  knownArtistIds: ReadonlySet<string>,
): Promise<RecommendedArtist[]> {
  const found = await Promise.all(
    profile.genres.slice(0, LIKED_GENRES).map(async (genre) => {
      // Plain text, because Spotify's `genre:"…"` filter returns unrelated
      // artists or none. Text also matches names, so only artists who really
      // carry the genre are kept.
      const query = genre.replace(/[":\\]/g, " ").trim();
      if (!query) return [];
      const results = await settle(() =>
        discovery.search({
          query,
          type: "artist",
          limit: ARTIST_SEARCH_LIMIT,
          userId,
        }),
      );
      return (results?.artists ?? []).filter((artist) =>
        artist.genres.some((own) => own.toLowerCase() === genre.toLowerCase()),
      );
    }),
  );

  const unique = new Map(
    found.flat().map((artist) => [artist.id, artist] as const),
  );
  return [...unique.values()]
    .filter((artist) => !knownArtistIds.has(artist.id))
    .map((artist) => ({
      artist,
      genres: likedGenres(profile, artist.genres),
      // Popularity settles near-ties, so a better-known name comes first.
      fit:
        genreMatch(profile, artist.genres) +
        0.3 * ((artist.popularity ?? 0) / 100),
    }))
    .sort((a, b) => b.fit - a.fit)
    .slice(0, MAX_ARTISTS)
    .map(({ artist, genres }) => ({ artist, genres }));
}

/** An artist's best-known albums, or their latest when search cannot find them. */
async function likedArtistAlbums(
  discovery: RecommendationInput["discovery"],
  userId: string,
  artistId: string,
  name: string,
): Promise<DiscoveryAlbum[]> {
  const known = await searchArtistAlbums(discovery, userId, artistId, name);
  if (known.length) return known.slice(0, ALBUMS_PER_LIKED_ARTIST);

  // Search matches names loosely ("Elder" finds only Elderbrook), so an artist
  // it misses is read by ID. That takes several requests, hence only then.
  const detail = await settle(() => discovery.getArtist({ artistId, userId }));
  return oneEditionEach(byArtist(detail?.albums ?? [], artistId)).slice(
    0,
    ALBUMS_PER_LIKED_ARTIST,
  );
}

/** Albums by exactly this artist, in Spotify's order: best known first. */
async function searchArtistAlbums(
  discovery: RecommendationInput["discovery"],
  userId: string,
  artistId: string,
  name: string,
): Promise<DiscoveryAlbum[]> {
  const results = await settle(() =>
    discovery.search({
      query: `artist:"${name.replace(/["\\]/g, " ").trim()}"`,
      type: "album",
      limit: ARTIST_SEARCH_LIMIT,
      userId,
    }),
  );
  return oneEditionEach(byArtist(results?.albums ?? [], artistId));
}

/** Full albums credited to the artist first: no singles, EPs or compilations. */
function byArtist(albums: readonly DiscoveryAlbum[], artistId: string) {
  return albums.filter(
    (album) => album.albumType === "album" && album.artistIds[0] === artistId,
  );
}

/** Keeps the earliest release of each album, in the place its first edition had. */
function oneEditionEach(albums: readonly DiscoveryAlbum[]) {
  const kept = new Map<string, DiscoveryAlbum>();
  for (const album of albums) {
    const key = editionOf(album);
    const current = kept.get(key);
    if (
      !current ||
      (album.releaseDate ?? "9999") < (current.releaseDate ?? "9999")
    ) {
      kept.set(key, album);
    }
  }
  return [...kept.values()];
}

function editionOf(album: DiscoveryAlbum) {
  return `${album.artistIds[0] ?? album.artist}:${editionKey(album.title)}`;
}

function likedGenres(profile: TasteProfile, genres: readonly string[]) {
  const score = (genre: string) =>
    profile.genreScores.get(genre.trim().toLowerCase()) ?? 0;
  return genres
    .filter((genre) => score(genre) > 0)
    .sort((a, b) => score(b) - score(a));
}

/**
 * Runs one provider call whose failure costs only its own candidates. A provider
 * failure (rate limit, outage, no such artist) is absorbed; anything else is a
 * bug and still throws.
 */
async function settle<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (error) {
    if (isDiscoveryProviderError(error)) return null;
    throw error;
  }
}
