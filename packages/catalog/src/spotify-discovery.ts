import { z } from "zod";

import {
  DiscoveryAlbumDetailSchema,
  DiscoveryAlbumSchema,
  DiscoveryArtistSchema,
  DiscoverySearchResultsSchema,
  DiscoveryTrackSchema,
  type DiscoveryAlbum,
  type DiscoveryAlbumDetail,
  type DiscoveryArtist,
  type DiscoverySearchResults,
  type DiscoveryTrack,
} from "@vinylhound/contracts";

import { createBoundedCache } from "./bounded-cache.ts";
import {
  DiscoveryProviderError,
  isDiscoveryProviderError,
  type DiscoveryAlbumSummaries,
  type DiscoveryProvider,
  type DiscoverySearchInput,
  type GetDiscoveryAlbumInput,
  type GetDiscoveryAlbumSummariesInput,
  type GetDiscoveryArtistInput,
} from "./discovery-provider.ts";

// A single search request must work with Spotify Personal as well as Business.
const SPOTIFY_SEARCH_MAX_LIMIT = 10;
// Both tiers cap artist albums at 10 per request. Keep the 50-item browse window.
const SPOTIFY_ARTIST_ALBUM_PAGE_SIZE = 10;
const SPOTIFY_ARTIST_ALBUM_MAX_ITEMS = 50;

const SpotifyIdSchema = z.string().regex(/^[A-Za-z0-9]{22}$/);

const SpotifyImageSchema = z
  .object({
    url: z.string().min(1),
    height: z.number().int().positive().nullable().optional(),
    width: z.number().int().positive().nullable().optional(),
  })
  .passthrough();

const SpotifyArtistRefSchema = z
  .object({
    id: z.string().min(1).nullable().optional(),
    name: z.string().min(1),
  })
  .passthrough();

const SpotifyExternalUrlsSchema = z
  .object({ spotify: z.string().min(1).optional() })
  .passthrough();

const SpotifyArtistSchema = z
  .object({
    id: SpotifyIdSchema,
    name: z.string().min(1),
    images: z.array(SpotifyImageSchema).optional(),
    genres: z.array(z.string().min(1)).optional(),
    popularity: z.number().int().min(0).max(100).optional(),
    external_urls: SpotifyExternalUrlsSchema.optional(),
  })
  .passthrough();

const SpotifyAlbumSchema = z
  .object({
    id: SpotifyIdSchema,
    name: z.string().min(1),
    album_type: z.string().min(1).optional(),
    artists: z.array(SpotifyArtistRefSchema).optional(),
    images: z.array(SpotifyImageSchema).optional(),
    release_date: z.string().optional(),
    total_tracks: z.number().int().nonnegative().optional(),
    external_urls: SpotifyExternalUrlsSchema.optional(),
  })
  .passthrough();

const SpotifyTrackSchema = z
  .object({
    id: SpotifyIdSchema,
    name: z.string().min(1),
    artists: z.array(SpotifyArtistRefSchema).optional(),
    album: SpotifyAlbumSchema.partial({ id: true }).optional(),
    duration_ms: z.number().int().nonnegative().optional(),
    track_number: z.number().int().positive().optional(),
    disc_number: z.number().int().positive().optional(),
    external_urls: SpotifyExternalUrlsSchema.optional(),
  })
  .passthrough();

/**
 * Spotify occasionally returns `null` entries inside paging arrays (most often
 * for regionally unavailable items). Every list is parsed as nullable so one
 * bad entry degrades to a shorter result list rather than failing the request.
 */
function nullableItems<Schema extends z.ZodTypeAny>(schema: Schema) {
  return z
    .object({ items: z.array(schema.nullable()).optional() })
    .passthrough();
}

const SpotifySearchResponseSchema = z
  .object({
    artists: nullableItems(SpotifyArtistSchema).optional(),
    albums: nullableItems(SpotifyAlbumSchema).optional(),
    tracks: nullableItems(SpotifyTrackSchema).optional(),
  })
  .passthrough();

const SpotifyAlbumDetailSchema = SpotifyAlbumSchema.extend({
  label: z.string().min(1).nullable().optional(),
  genres: z.array(z.string().min(1)).optional(),
  external_ids: z
    .object({
      upc: z.string().min(1).nullable().optional(),
      ean: z.string().min(1).nullable().optional(),
    })
    .passthrough()
    .optional(),
  tracks: nullableItems(SpotifyTrackSchema).optional(),
}).passthrough();

const SpotifyArtistAlbumsSchema = nullableItems(SpotifyAlbumSchema).extend({
  next: z.string().nullish(),
});

const SpotifyTokenSchema = z
  .object({
    access_token: z.string().min(1),
    expires_in: z.number().int().positive(),
  })
  .passthrough();

/** `GET /artists?ids=` answers at most this many artists per request. */
const SPOTIFY_ARTIST_BATCH_SIZE = 50;
/** After a failed genre lookup, how long albums go without before asking again. */
const GENRE_RETRY_MS = 60_000;

const SpotifyArtistBatchSchema = z
  .object({ artists: z.array(SpotifyArtistSchema.nullable()) })
  .passthrough();

/** `GET /albums?ids=` answers at most this many albums per request. */
const SPOTIFY_ALBUM_BATCH_SIZE = 20;

const SpotifyAlbumBatchSchema = z
  .object({ albums: z.array(SpotifyAlbumDetailSchema.nullable()) })
  .passthrough();

/**
 * Stored in the cache for an album Spotify said does not exist, so a record
 * that points at a removed album costs one request per few minutes rather than
 * one per page view.
 */
const NOT_FOUND = Symbol("spotify-not-found");

export interface SpotifyDiscoveryOptions {
  clientId: string;
  clientSecret: string;
  baseUrl?: string;
  accountsUrl?: string;
  fetch?: typeof fetch;
  /** How long searches and artist pages are kept. Default one hour. */
  cacheTtlMs?: number;
  /**
   * How long an album (and so its cover and tracklist) is kept. Default six
   * hours. Spotify's terms allow only temporary caching and ask for current
   * data, so this is bounded rather than "until evicted"; Spotify itself sends
   * `max-age=0`, which carries no usable freshness signal.
   */
  albumCacheTtlMs?: number;
  /** How long "no such album" is remembered. Default five minutes. */
  notFoundCacheTtlMs?: number;
  maxCacheEntries?: number;
  timeoutMs?: number;
  /**
   * Extra tries after a timeout, a dropped connection or a 5xx from Spotify.
   * These are usually over in a moment, and without a retry each one surfaced
   * to the reader as a 502 on an album they had just clicked. A rate limit, a
   * 4xx or rejected credentials is never retried. Default 2; 0 turns it off.
   */
  maxRetries?: number;
  /** Pause before the first retry; each further retry waits one step longer. Default 250. */
  retryDelayMs?: number;
  now?: () => number;
}

export function createSpotifyDiscovery(
  options: SpotifyDiscoveryOptions,
): DiscoveryProvider {
  const baseUrl = (options.baseUrl ?? "https://api.spotify.com/v1").replace(
    /\/$/,
    "",
  );
  const accountsUrl =
    options.accountsUrl ?? "https://accounts.spotify.com/api/token";
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 250);
  const cacheTtlMs = options.cacheTtlMs ?? 60 * 60 * 1_000;
  const albumCacheTtlMs = options.albumCacheTtlMs ?? 6 * 60 * 60 * 1_000;
  const notFoundCacheTtlMs = options.notFoundCacheTtlMs ?? 5 * 60 * 1_000;
  // One cache for every caller of this process. In staging and production that
  // process is `apps/discovery`, so it is shared by every user and every web
  // replica; albums are the bulk of what the library asks for, hence 2000.
  const cache = createBoundedCache<unknown>({
    maxEntries: options.maxCacheEntries ?? 2_000,
    ttlMs: cacheTtlMs,
    now,
  });
  // Concurrent callers asking for the same thing share one request.
  const inflight = new Map<string, Promise<unknown>>();

  let token: { value: string; expiresAt: number } | null = null;
  // Concurrent requests that all find the token expired must not each mint a
  // new one; the first refresh is shared by every caller waiting on it.
  let tokenRefresh: Promise<string> | null = null;

  async function mintToken(): Promise<string> {
    const credentials = Buffer.from(
      `${options.clientId}:${options.clientSecret}`,
    ).toString("base64");
    let response: Response;
    try {
      response = await request(accountsUrl, {
        method: "POST",
        headers: {
          authorization: `Basic ${credentials}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new DiscoveryProviderError(
        "provider_unavailable",
        true,
        "Spotify could not be reached.",
      );
    }
    if (!response.ok) {
      // 400/401 here means the configured credentials are wrong, which no
      // amount of retrying fixes.
      throw new DiscoveryProviderError(
        response.status === 400 || response.status === 401
          ? "not_configured"
          : "provider_unavailable",
        response.status !== 400 && response.status !== 401,
        response.status === 400 || response.status === 401
          ? "The configured Spotify credentials were rejected."
          : "Spotify could not issue an access token.",
      );
    }
    const parsed = SpotifyTokenSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new DiscoveryProviderError(
        "invalid_response",
        false,
        "Spotify returned an unexpected token response.",
      );
    }
    token = {
      value: parsed.data.access_token,
      // Refresh a minute early so a request never races the expiry boundary.
      expiresAt: now() + parsed.data.expires_in * 1_000 - 60_000,
    };
    return token.value;
  }

  async function accessToken(forceRefresh = false): Promise<string> {
    if (forceRefresh) {
      token = null;
      tokenRefresh = null;
    }
    if (token && token.expiresAt > now()) return token.value;
    tokenRefresh ??= mintToken().finally(() => {
      tokenRefresh = null;
    });
    return tokenRefresh;
  }

  async function callApi(path: string, params: URLSearchParams) {
    const url = `${baseUrl}${path}?${params.toString()}`;

    async function attempt(bearer: string) {
      try {
        return await request(url, {
          headers: {
            authorization: `Bearer ${bearer}`,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new DiscoveryProviderError(
          "provider_unavailable",
          true,
          "Spotify could not be reached.",
        );
      }
    }

    async function send() {
      const first = await attempt(await accessToken());
      // The cached token was revoked or expired early; mint a fresh one once.
      return first.status === 401 ? attempt(await accessToken(true)) : first;
    }

    let response: Response | undefined;
    for (let retry = 0; ; retry += 1) {
      const lastTry = retry >= maxRetries;
      try {
        response = await send();
      } catch (error) {
        // Only "Spotify could not be reached" is worth another go; a token
        // refusal or a malformed token response will fail the same way again.
        const transient =
          isDiscoveryProviderError(error) &&
          error.retryable &&
          error.category === "provider_unavailable";
        if (lastTry || !transient) throw error;
        await pause(retryDelayMs * (retry + 1));
        continue;
      }
      if (response.status < 500 || lastTry) break;
      // Release the failed response's connection before asking again.
      await response.body?.cancel().catch(() => undefined);
      await pause(retryDelayMs * (retry + 1));
    }

    if (response.status === 429) {
      throw new DiscoveryProviderError(
        "rate_limit",
        true,
        "Spotify is rate limiting requests. Try again shortly.",
      );
    }
    if (response.status === 404) {
      throw new DiscoveryProviderError(
        "not_found",
        false,
        "That Spotify record does not exist.",
      );
    }
    if (!response.ok) {
      // Spotify explains refusals in the body, and those explanations are
      // often the whole diagnosis — a 403 here means "the account that owns
      // this app needs an active Premium subscription", which no retry and no
      // credential change fixes. Losing that text turns a one-line answer into
      // an afternoon.
      const reason = await readFailureReason(response);
      if (response.status === 401 || response.status === 403) {
        throw new DiscoveryProviderError(
          "not_configured",
          false,
          reason
            ? `Spotify rejected this request: ${reason}`
            : "The configured Spotify credentials were rejected.",
        );
      }
      throw new DiscoveryProviderError(
        "provider_unavailable",
        true,
        reason
          ? `Spotify could not answer the request (${response.status}): ${reason}`
          : `Spotify could not answer the request (${response.status}).`,
      );
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new DiscoveryProviderError(
        "invalid_response",
        false,
        "Spotify returned a malformed response.",
      );
    }
  }

  function notFoundError() {
    return new DiscoveryProviderError(
      "not_found",
      false,
      "That Spotify record does not exist.",
    );
  }

  async function cachedCall(
    cacheKey: string,
    path: string,
    params: URLSearchParams,
    ttlMs: number = cacheTtlMs,
  ) {
    const cached = cache.get(cacheKey);
    if (cached === NOT_FOUND) throw notFoundError();
    if (cached !== undefined) return cached;

    const pending = inflight.get(cacheKey);
    if (pending) return pending;

    const call = callApi(path, params)
      .then((value) => {
        cache.set(cacheKey, value, ttlMs);
        return value;
      })
      .catch((error: unknown) => {
        if (isDiscoveryProviderError(error) && error.category === "not_found") {
          cache.set(cacheKey, NOT_FOUND, notFoundCacheTtlMs);
        }
        throw error;
      })
      .finally(() => {
        inflight.delete(cacheKey);
      });
    inflight.set(cacheKey, call);
    return call;
  }

  /** The cached raw album object, fetching it alone if nobody has yet. */
  function albumPayload(id: string) {
    return cachedCall(
      `album:${id}`,
      `/albums/${id}`,
      new URLSearchParams(),
      albumCacheTtlMs,
    );
  }

  /**
   * Fills the cache for up to {@link SPOTIFY_ALBUM_BATCH_SIZE} albums in one
   * request. An ID Spotify has no album for comes back `null` and is
   * remembered as missing; callers read the outcome back out of the cache.
   */
  async function fetchAlbumBatch(ids: string[]): Promise<void> {
    const payload = await callApi(
      "/albums",
      new URLSearchParams({ ids: ids.join(",") }),
    );
    const parsed = SpotifyAlbumBatchSchema.safeParse(payload);
    // The response is positional, so a count that does not match cannot be
    // trusted to line up with the IDs asked for.
    if (!parsed.success || parsed.data.albums.length !== ids.length) {
      throw new DiscoveryProviderError(
        "invalid_response",
        false,
        "Spotify returned an unexpected albums response.",
      );
    }
    ids.forEach((id, index) => {
      const album = parsed.data.albums[index];
      if (album && album.id === id) {
        cache.set(`album:${id}`, album, albumCacheTtlMs);
      } else {
        cache.set(`album:${id}`, NOT_FOUND, notFoundCacheTtlMs);
      }
    });
  }

  function summaryFromPayload(payload: unknown): DiscoveryAlbum | null {
    const parsed = SpotifyAlbumSchema.safeParse(payload);
    return parsed.success ? (toAlbum(parsed.data)[0] ?? null) : null;
  }

  let genresRetryAt = 0;

  /**
   * Gives each album its artist's genres. Spotify has a `genres` field on albums
   * but leaves it empty, so the artist's are the only ones there are. One batched
   * request covers every artist not already cached.
   *
   * Genres are an extra: any failure leaves them off the albums and is never
   * raised, and stops further attempts for a minute so a page that cannot have
   * them is not slowed by asking each time.
   */
  async function withGenres<T extends DiscoveryAlbum>(
    albums: T[],
  ): Promise<T[]> {
    const wanted = [...new Set(albums.flatMap((album) => album.artistIds))];
    const genres = new Map<string, string[]>();
    const cold: string[] = [];
    for (const id of wanted) {
      const cached = cache.get(`genres:${id}`);
      if (cached === undefined) cold.push(id);
      else genres.set(id, cached as string[]);
    }

    if (cold.length && now() >= genresRetryAt) {
      try {
        for (
          let start = 0;
          start < cold.length;
          start += SPOTIFY_ARTIST_BATCH_SIZE
        ) {
          const ids = cold.slice(start, start + SPOTIFY_ARTIST_BATCH_SIZE);
          const parsed = SpotifyArtistBatchSchema.safeParse(
            await callApi(
              "/artists",
              new URLSearchParams({ ids: ids.join(",") }),
            ),
          );
          if (!parsed.success) {
            genresRetryAt = now() + GENRE_RETRY_MS;
            break;
          }
          const found = new Map(
            parsed.data.artists.flatMap((artist) =>
              artist ? [[artist.id, artist.genres ?? []] as const] : [],
            ),
          );
          for (const id of ids) {
            const list = (found.get(id) ?? []).slice(0, 20);
            genres.set(id, list);
            cache.set(`genres:${id}`, list, albumCacheTtlMs);
          }
        }
      } catch (error) {
        if (!isDiscoveryProviderError(error)) throw error;
        genresRetryAt = now() + GENRE_RETRY_MS;
      }
    }

    return albums.map((album) => {
      // The first credited artist with any genres speaks for the album.
      const known = album.artistIds.flatMap((id) => {
        const list = genres.get(id);
        return list ? [list] : [];
      });
      if (!known.length) return album;
      return { ...album, genres: known.find((list) => list.length) ?? [] };
    });
  }

  async function getArtistAlbums(id: string): Promise<DiscoveryAlbum[]> {
    const albums: DiscoveryAlbum[] = [];
    for (
      let offset = 0;
      offset < SPOTIFY_ARTIST_ALBUM_MAX_ITEMS;
      offset += SPOTIFY_ARTIST_ALBUM_PAGE_SIZE
    ) {
      const payload = await cachedCall(
        `artist-albums:${id}:${offset}`,
        `/artists/${id}/albums`,
        new URLSearchParams({
          include_groups: "album,single,compilation",
          limit: String(SPOTIFY_ARTIST_ALBUM_PAGE_SIZE),
          offset: String(offset),
        }),
      );
      const parsed = SpotifyArtistAlbumsSchema.safeParse(payload);
      if (!parsed.success) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected artist response.",
        );
      }
      for (const album of parsed.data.items ?? []) {
        if (album) albums.push(...toAlbum(album));
      }
      // Use the next link only as a signal; keep requests on our configured endpoint.
      if (!parsed.data.next) break;
    }
    return dedupeAlbums(albums);
  }

  return {
    async search(input: DiscoverySearchInput): Promise<DiscoverySearchResults> {
      const query = input.query.trim();
      if (!query) {
        throw new TypeError("A discovery search needs a query.");
      }
      const limit = Math.min(
        Math.max(input.limit ?? SPOTIFY_SEARCH_MAX_LIMIT, 1),
        SPOTIFY_SEARCH_MAX_LIMIT,
      );
      const type = input.type ?? "all";
      const types = type === "all" ? ["artist", "album", "track"] : [type];

      const params = new URLSearchParams({
        q: query,
        type: types.join(","),
        limit: String(limit),
      });
      const payload = await cachedCall(
        `search:${query.toLowerCase()}:${types.join(",")}:${limit}`,
        "/search",
        params,
      );
      const parsed = SpotifySearchResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected search response.",
        );
      }

      const albums = (parsed.data.albums?.items ?? []).flatMap((album) =>
        album ? toAlbum(album) : [],
      );
      return DiscoverySearchResultsSchema.parse({
        artists: (parsed.data.artists?.items ?? []).flatMap((artist) =>
          artist ? toArtist(artist) : [],
        ),
        albums: await withGenres(albums),
        tracks: (parsed.data.tracks?.items ?? []).flatMap((track) =>
          track ? toTrack(track, null) : [],
        ),
      } satisfies DiscoverySearchResults);
    },

    async getArtist({ artistId }: GetDiscoveryArtistInput) {
      const id = requireSpotifyId(artistId, "artist");
      const [artistPayload, albums] = await Promise.all([
        cachedCall(`artist:${id}`, `/artists/${id}`, new URLSearchParams()),
        getArtistAlbums(id),
      ]);

      const parsedArtist = SpotifyArtistSchema.safeParse(artistPayload);
      if (!parsedArtist.success) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected artist response.",
        );
      }
      const artist = toArtist(parsedArtist.data)[0];
      if (!artist) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected artist response.",
        );
      }

      // The artist's own genres are already here, so no lookup is needed.
      return {
        artist,
        albums: albums.map((album) => ({ ...album, genres: artist.genres })),
      };
    },

    async getAlbum({
      albumId,
    }: GetDiscoveryAlbumInput): Promise<DiscoveryAlbumDetail> {
      const id = requireSpotifyId(albumId, "album");
      const payload = await albumPayload(id);
      const parsed = SpotifyAlbumDetailSchema.safeParse(payload);
      if (!parsed.success) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected album response.",
        );
      }
      const album = toAlbum(parsed.data)[0];
      if (!album) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected album response.",
        );
      }

      const cover = album.coverUrl;
      const tracks = (parsed.data.tracks?.items ?? []).flatMap((track) =>
        track
          ? toTrack(
              track,
              { id: album.id, title: album.title, coverUrl: cover },
              album.artist,
            )
          : [],
      );

      const detail = DiscoveryAlbumDetailSchema.safeParse({
        ...album,
        label: nonEmpty(parsed.data.label),
        barcode:
          nonEmpty(parsed.data.external_ids?.upc) ??
          nonEmpty(parsed.data.external_ids?.ean),
        genres: parsed.data.genres?.length
          ? parsed.data.genres.slice(0, 20)
          : ((await withGenres([album]))[0]?.genres ?? []),
        tracks: tracks.slice(0, 200),
      });
      if (!detail.success) {
        throw new DiscoveryProviderError(
          "invalid_response",
          false,
          "Spotify returned an unexpected album response.",
        );
      }
      return detail.data;
    },

    async getAlbumSummaries({
      albumIds,
      maxFetches,
      includeGenres = false,
    }: GetDiscoveryAlbumSummariesInput): Promise<DiscoveryAlbumSummaries> {
      const found = new Map<string, DiscoveryAlbum>();
      const missing = new Set<string>();
      const cold: string[] = [];

      // Warm entries are free: they are answered from the cache every user
      // shares and never count against the fetch budget.
      for (const id of new Set(albumIds)) {
        if (!SpotifyIdSchema.safeParse(id).success) {
          missing.add(id);
          continue;
        }
        const cached = cache.get(`album:${id}`);
        if (cached === NOT_FOUND) {
          missing.add(id);
          continue;
        }
        const summary =
          cached === undefined ? null : summaryFromPayload(cached);
        if (summary) found.set(id, summary);
        else cold.push(id);
      }

      const budget = Math.max(0, Math.floor(maxFetches));
      const fetchNow = cold.slice(0, budget);
      const pending = new Set(cold.slice(budget));

      // Settles one ID from the cache after a fetch, or says why it cannot.
      function settle(id: string) {
        const cached = cache.get(`album:${id}`);
        if (cached === NOT_FOUND) {
          missing.add(id);
          return;
        }
        const summary =
          cached === undefined ? null : summaryFromPayload(cached);
        // A payload that does not parse into an album is no more displayable
        // than a missing one.
        if (summary) found.set(id, summary);
        else missing.add(id);
      }

      for (
        let start = 0;
        start < fetchNow.length;
        start += SPOTIFY_ALBUM_BATCH_SIZE
      ) {
        const chunk = fetchNow.slice(start, start + SPOTIFY_ALBUM_BATCH_SIZE);
        try {
          await fetchAlbumBatch(chunk);
          for (const id of chunk) settle(id);
          continue;
        } catch (error) {
          if (isDiscoveryProviderError(error)) {
            // Credentials are wrong for everything; surface it. A rate limit
            // would fail every later request the same way, so stop asking.
            if (error.category === "not_configured") throw error;
            if (error.category === "rate_limit") {
              for (const id of fetchNow.slice(start)) pending.add(id);
              break;
            }
          }
          // Anything else (the batch endpoint failing, an unexpected shape):
          // fall back to one request per album so a single bad answer does
          // not hide the whole page.
        }

        for (const id of chunk) {
          try {
            await albumPayload(id);
            settle(id);
          } catch (error) {
            if (isDiscoveryProviderError(error)) {
              if (error.category === "not_found") {
                missing.add(id);
                continue;
              }
              if (error.category === "not_configured") throw error;
            }
            // Down or limited: this one and the rest wait for a later call.
            for (const rest of fetchNow.slice(start)) {
              if (!found.has(rest) && !missing.has(rest)) pending.add(rest);
            }
            return finish();
          }
        }
      }

      return finish();

      async function finish(): Promise<DiscoveryAlbumSummaries> {
        const albums = [...found.values()];
        return {
          albums: includeGenres ? await withGenres(albums) : albums,
          pendingIds: [...pending].filter(
            (id) => !found.has(id) && !missing.has(id),
          ),
          missingIds: [...missing],
        };
      }
    },
  };
}

/**
 * Spotify returns either a JSON envelope (`{ error: { message } }`) or bare
 * text. Both are read defensively: a failure to parse the explanation must
 * never replace the original failure.
 */
function pause(ms: number) {
  return ms > 0
    ? new Promise<void>((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

async function readFailureReason(response: Response) {
  try {
    const text = (await response.text()).trim();
    if (!text) return null;
    try {
      const parsed: unknown = JSON.parse(text);
      const message =
        typeof parsed === "object" && parsed !== null
          ? ((parsed as { error?: { message?: unknown } }).error?.message ??
            (parsed as { error_description?: unknown }).error_description)
          : null;
      if (typeof message === "string" && message.trim()) {
        return message.trim().slice(0, 300);
      }
    } catch {
      // Not JSON; the raw text is the explanation.
    }
    return text.slice(0, 300);
  } catch {
    return null;
  }
}

function requireSpotifyId(value: string, label: string) {
  const parsed = SpotifyIdSchema.safeParse(value);
  if (!parsed.success) {
    // A malformed ID can never match a record, so it is answered locally
    // rather than spending a request to be told the same thing.
    throw new DiscoveryProviderError(
      "not_found",
      false,
      `That Spotify ${label} does not exist.`,
    );
  }
  return parsed.data;
}

function nonEmpty(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function spotifyUrl(
  external: { spotify?: string } | undefined,
  kind: "artist" | "album" | "track",
  id: string,
) {
  const url = external?.spotify?.trim();
  return url && url.startsWith("https://")
    ? url
    : `https://open.spotify.com/${kind}/${id}`;
}

function largestImage(images: { url: string }[] | undefined) {
  // Spotify orders images widest-first, so the head is the best available.
  const url = images?.[0]?.url?.trim();
  return url && url.startsWith("https://") ? url : null;
}

function joinArtists(artists: { name: string }[] | undefined) {
  const names = (artists ?? [])
    .map((artist) => artist.name.trim())
    .filter(Boolean);
  return names.length ? names.join(", ") : null;
}

/**
 * Spotify reports dates at year, month, or day precision, and occasionally
 * emits placeholders such as `0000`. Anything that is not a usable calendar
 * year is dropped rather than stored as a fact.
 */
function toReleaseDate(value: string | undefined) {
  const trimmed = value?.trim() ?? "";
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(trimmed)) {
    return { releaseDate: null, releaseYear: null };
  }
  const year = Number.parseInt(trimmed.slice(0, 4), 10);
  if (!Number.isFinite(year) || year < 1000 || year > 2999) {
    return { releaseDate: null, releaseYear: null };
  }
  return { releaseDate: trimmed, releaseYear: year };
}

function toAlbumType(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized === "single" || normalized === "compilation"
    ? normalized
    : "album";
}

function toArtist(
  artist: z.infer<typeof SpotifyArtistSchema>,
): DiscoveryArtist[] {
  const parsed = DiscoveryArtistSchema.safeParse({
    id: artist.id,
    name: artist.name.trim(),
    imageUrl: largestImage(artist.images),
    genres: (artist.genres ?? []).slice(0, 20),
    popularity: artist.popularity ?? null,
    externalUrl: spotifyUrl(artist.external_urls, "artist", artist.id),
  });
  return parsed.success ? [parsed.data] : [];
}

function toAlbum(album: z.infer<typeof SpotifyAlbumSchema>): DiscoveryAlbum[] {
  const artist = joinArtists(album.artists);
  if (!artist) return [];
  const { releaseDate, releaseYear } = toReleaseDate(album.release_date);
  const parsed = DiscoveryAlbumSchema.safeParse({
    id: album.id,
    title: album.name.trim(),
    artist,
    artistIds: (album.artists ?? []).flatMap((entry) =>
      entry.id && SpotifyIdSchema.safeParse(entry.id).success ? [entry.id] : [],
    ),
    albumType: toAlbumType(album.album_type),
    releaseDate,
    releaseYear,
    totalTracks: album.total_tracks ?? null,
    coverUrl: largestImage(album.images),
    externalUrl: spotifyUrl(album.external_urls, "album", album.id),
  });
  return parsed.success ? [parsed.data] : [];
}

function toTrack(
  track: z.infer<typeof SpotifyTrackSchema>,
  album: { id: string; title: string; coverUrl: string | null } | null,
  fallbackArtist?: string,
): DiscoveryTrack[] {
  const artist = joinArtists(track.artists) ?? fallbackArtist ?? null;
  if (!artist) return [];
  // On an album page Spotify's simplified track objects omit `album`, so the
  // album being viewed is threaded in by the caller instead.
  const albumId = album?.id ?? track.album?.id ?? null;
  const albumTitle = album?.title ?? track.album?.name?.trim() ?? null;
  const coverUrl = album?.coverUrl ?? largestImage(track.album?.images);
  const parsed = DiscoveryTrackSchema.safeParse({
    id: track.id,
    title: track.name.trim(),
    artist,
    albumId:
      albumId && SpotifyIdSchema.safeParse(albumId).success ? albumId : null,
    albumTitle,
    coverUrl,
    durationMs: track.duration_ms ? track.duration_ms : null,
    trackNumber: track.track_number ?? null,
    discNumber: track.disc_number ?? null,
    externalUrl: spotifyUrl(track.external_urls, "track", track.id),
  });
  return parsed.success ? [parsed.data] : [];
}

/**
 * An artist's album list routinely repeats one album across markets. They are
 * collapsed on normalized title plus release year so a discography reads as a
 * discography rather than as the same record eight times.
 */
function dedupeAlbums(albums: DiscoveryAlbum[]) {
  const seen = new Map<string, DiscoveryAlbum>();
  for (const album of albums) {
    const key = `${album.albumType}:${album.title.toLowerCase()}:${album.releaseYear ?? ""}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, album);
      continue;
    }
    // Prefer the entry that carries artwork, then the one with more tracks.
    if (!existing.coverUrl && album.coverUrl) {
      seen.set(key, album);
    } else if ((album.totalTracks ?? 0) > (existing.totalTracks ?? 0)) {
      seen.set(key, album);
    }
  }
  return [...seen.values()].sort(
    (left, right) => (right.releaseYear ?? 0) - (left.releaseYear ?? 0),
  );
}
