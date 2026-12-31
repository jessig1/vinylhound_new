import { describe, expect, it } from "vitest";

import { DiscoveryProviderError } from "./discovery-provider.ts";
import {
  createSpotifyDiscovery,
  type SpotifyDiscoveryOptions,
} from "./spotify-discovery.ts";

const TOKEN_URL = "https://accounts.test/token";
const BASE_URL = "https://api.test/v1";
const userId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const tokenBody = { access_token: "token-1", expires_in: 3600 };

const milesArtist = {
  id: "0kbYTNQb4Pb1rPbbaF0pT4",
  name: "Miles Davis",
  images: [{ url: "https://i.test/miles-640.jpg", width: 640, height: 640 }],
  genres: ["jazz", "bebop"],
  popularity: 74,
  external_urls: {
    spotify: "https://open.spotify.com/artist/0kbYTNQb4Pb1rPbbaF0pT4",
  },
};

const kindOfBlueAlbum = {
  id: "1weenld61qoidwYuZ1GESA",
  name: "Kind of Blue",
  album_type: "album",
  artists: [{ id: "0kbYTNQb4Pb1rPbbaF0pT4", name: "Miles Davis" }],
  images: [{ url: "https://i.test/kob-640.jpg", width: 640, height: 640 }],
  release_date: "1959-08-17",
  total_tracks: 5,
  external_urls: {
    spotify: "https://open.spotify.com/album/1weenld61qoidwYuZ1GESA",
  },
};

/** `GET /artists?ids=`, which fills in the genres of the albums on hand. */
function isGenreLookup(url: string) {
  return new URL(url).pathname.endsWith("/artists");
}

function createProvider(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  overrides: Partial<SpotifyDiscoveryOptions> = {},
) {
  const calls: string[] = [];
  const provider = createSpotifyDiscovery({
    clientId: "id",
    clientSecret: "secret",
    accountsUrl: TOKEN_URL,
    baseUrl: BASE_URL,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      return handler(url, init);
    }) as typeof fetch,
    // Tests must not sit through the real back-off between retries.
    retryDelayMs: 0,
    ...overrides,
  });
  return { provider, calls };
}

describe("createSpotifyDiscovery", () => {
  it("requests a client-credentials token once and reuses it across calls", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({ artists: { items: [milesArtist] } });
    });

    await provider.search({ query: "miles davis", type: "artist", userId });
    await provider.search({ query: "coltrane", type: "artist", userId });

    expect(calls.filter((url) => url === TOKEN_URL)).toHaveLength(1);
  });

  it("evicts the oldest cached search once maxCacheEntries is exceeded", async () => {
    const { provider, calls } = createProvider(
      (url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        return jsonResponse({ artists: { items: [milesArtist] } });
      },
      { maxCacheEntries: 1 },
    );

    await provider.search({ query: "miles davis", type: "artist", userId });
    await provider.search({ query: "coltrane", type: "artist", userId });
    await provider.search({ query: "miles davis", type: "artist", userId });

    expect(calls.filter((url) => url !== TOKEN_URL)).toHaveLength(3);
  });

  it("maps artists, albums and tracks out of one unified search", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({
        artists: { items: [milesArtist] },
        albums: { items: [kindOfBlueAlbum] },
        tracks: {
          items: [
            {
              id: "7q3kkfAVpmcZ8g6JUThi3o",
              name: "So What",
              artists: [{ id: "0kbYTNQb4Pb1rPbbaF0pT4", name: "Miles Davis" }],
              album: kindOfBlueAlbum,
              duration_ms: 562_000,
              track_number: 1,
              disc_number: 1,
              external_urls: {
                spotify:
                  "https://open.spotify.com/track/7q3kkfAVpmcZ8g6JUThi3o",
              },
            },
          ],
        },
      });
    });

    const results = await provider.search({ query: "kind of blue", userId });

    expect(results.artists[0]).toMatchObject({
      id: "0kbYTNQb4Pb1rPbbaF0pT4",
      name: "Miles Davis",
      imageUrl: "https://i.test/miles-640.jpg",
      genres: ["jazz", "bebop"],
    });
    expect(results.albums[0]).toMatchObject({
      title: "Kind of Blue",
      artist: "Miles Davis",
      releaseDate: "1959-08-17",
      releaseYear: 1959,
      coverUrl: "https://i.test/kob-640.jpg",
    });
    expect(results.tracks[0]).toMatchObject({
      title: "So What",
      albumId: "1weenld61qoidwYuZ1GESA",
      albumTitle: "Kind of Blue",
      durationMs: 562_000,
    });
  });

  it.each([
    { requested: 12, sent: "10" },
    { requested: 50, sent: "10" },
    { requested: 4, sent: "4" },
  ])(
    "sends a Personal-compatible search limit ($requested → $sent)",
    async ({ requested, sent }) => {
      const { provider, calls } = createProvider((url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        if (Number(new URL(url).searchParams.get("limit")) > 10) {
          return jsonResponse({ error: { message: "Invalid limit" } }, 400);
        }
        return jsonResponse({ artists: { items: [milesArtist] } });
      });

      const result = await provider.search({
        query: "miles davis",
        limit: requested,
        userId,
      });

      const requests = calls.filter((url) => url !== TOKEN_URL);
      expect(requests).toHaveLength(1);
      expect(new URL(requests[0]!).searchParams.get("limit")).toBe(sent);
      expect(result.artists[0]?.id).toBe(milesArtist.id);
    },
  );

  it("drops null entries and unusable placeholder release dates", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({
        albums: {
          items: [
            null,
            { ...kindOfBlueAlbum, release_date: "0000" },
            // No artist credit at all: unusable as a result row.
            { ...kindOfBlueAlbum, id: "2weenld61qoidwYuZ1GESA", artists: [] },
          ],
        },
      });
    });

    const results = await provider.search({
      query: "kind of blue",
      type: "album",
      userId,
    });

    expect(results.albums).toHaveLength(1);
    expect(results.albums[0]).toMatchObject({
      releaseDate: null,
      releaseYear: null,
    });
  });

  it("combines and deduplicates discography pages without changing their filters", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      const { pathname, searchParams } = new URL(url);
      if (!pathname.endsWith("/albums")) return jsonResponse(milesArtist);
      if (Number(searchParams.get("limit")) > 10) {
        return jsonResponse({ error: { message: "Invalid limit" } }, 400);
      }
      if (searchParams.get("offset") === "0") {
        return jsonResponse({
          items: [{ ...kindOfBlueAlbum, images: [] }, null],
          next: `${BASE_URL}/artists/${milesArtist.id}/albums?offset=10&limit=10`,
        });
      }
      return jsonResponse({
        items: [
          { ...kindOfBlueAlbum, id: "3weenld61qoidwYuZ1GESA" },
          {
            ...kindOfBlueAlbum,
            id: "4weenld61qoidwYuZ1GESA",
            name: "Sketches of Spain",
            release_date: "1960-07-18",
          },
        ],
        next: null,
      });
    });

    const { artist, albums } = await provider.getArtist({
      artistId: milesArtist.id,
      userId,
    });

    expect(artist.name).toBe("Miles Davis");
    expect(albums.map((album) => album.title)).toEqual([
      "Sketches of Spain",
      "Kind of Blue",
    ]);
    expect(albums[1]?.coverUrl).toBe("https://i.test/kob-640.jpg");
    const albumCalls = calls
      .map((url) => new URL(url))
      .filter((url) => url.pathname.endsWith("/albums"));
    expect(
      albumCalls.map(({ searchParams }) => Object.fromEntries(searchParams)),
    ).toEqual([
      { include_groups: "album,single,compilation", limit: "10", offset: "0" },
      { include_groups: "album,single,compilation", limit: "10", offset: "10" },
    ]);
  });

  it("bounds discography lookups to five pages and reuses cached pages", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      const { pathname, searchParams } = new URL(url);
      if (!pathname.endsWith("/albums")) return jsonResponse(milesArtist);
      const offset = Number(searchParams.get("offset"));
      return jsonResponse({
        items: Array.from({ length: 10 }, (_, index) => ({
          ...kindOfBlueAlbum,
          id: String(offset + index).padStart(22, "0"),
          name: `Release ${offset + index}`,
        })),
        next: `${BASE_URL}/artists/${milesArtist.id}/albums?offset=${offset + 10}&limit=10`,
      });
    });

    const input = { artistId: milesArtist.id, userId };
    const results = await provider.getArtist(input);
    expect(results.albums).toHaveLength(50);
    expect(await provider.getArtist(input)).toEqual(results);
    const offsets = calls
      .map((url) => new URL(url))
      .filter((url) => url.pathname.endsWith("/albums"))
      .map(({ searchParams }) => searchParams.get("offset"));
    expect(offsets).toEqual(["0", "10", "20", "30", "40"]);
  });

  it("reads label, barcode and tracks from an album lookup", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({
        ...kindOfBlueAlbum,
        label: "Columbia",
        genres: ["jazz"],
        external_ids: { upc: "888880668875" },
        tracks: {
          items: [
            {
              id: "7q3kkfAVpmcZ8g6JUThi3o",
              name: "So What",
              duration_ms: 562_000,
              track_number: 1,
              disc_number: 1,
              external_urls: {
                spotify:
                  "https://open.spotify.com/track/7q3kkfAVpmcZ8g6JUThi3o",
              },
            },
          ],
        },
      });
    });

    const album = await provider.getAlbum({
      albumId: "1weenld61qoidwYuZ1GESA",
      userId,
    });

    expect(album).toMatchObject({
      title: "Kind of Blue",
      label: "Columbia",
      barcode: "888880668875",
      genres: ["jazz"],
    });
    // Simplified album tracks carry no artist of their own; the album's is used.
    expect(album.tracks[0]).toMatchObject({
      title: "So What",
      artist: "Miles Davis",
      albumId: "1weenld61qoidwYuZ1GESA",
      albumTitle: "Kind of Blue",
    });
  });

  it("rejects a malformed Spotify ID without spending a request", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      throw new Error("should not reach the API");
    });

    await expect(
      provider.getAlbum({ albumId: "not-a-spotify-id", userId }),
    ).rejects.toMatchObject({
      category: "not_found",
    });
    expect(calls).toHaveLength(0);
  });

  it("refreshes the token once when a cached one is rejected", async () => {
    let tokenRequests = 0;
    let apiRequests = 0;
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) {
        tokenRequests += 1;
        return jsonResponse({
          ...tokenBody,
          access_token: `token-${tokenRequests}`,
        });
      }
      apiRequests += 1;
      return apiRequests === 1
        ? jsonResponse({ error: { status: 401 } }, 401)
        : jsonResponse({ artists: { items: [milesArtist] } });
    });

    const results = await provider.search({
      query: "miles",
      type: "artist",
      userId,
    });

    expect(tokenRequests).toBe(2);
    expect(results.artists).toHaveLength(1);
  });

  it("maps a rate-limited response to a retryable rate_limit error", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({}, 429);
    });

    await expect(
      provider.search({ query: "miles", type: "artist", userId }),
    ).rejects.toMatchObject({ category: "rate_limit", retryable: true });
  });

  it("maps rejected credentials to not_configured rather than a retry", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL)
        return jsonResponse({ error: "invalid_client" }, 400);
      return jsonResponse({});
    });

    const failure = await provider
      .search({ query: "miles", type: "artist", userId })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(DiscoveryProviderError);
    expect(failure).toMatchObject({
      category: "not_configured",
      retryable: false,
    });
  });

  it("maps an unknown album to not_found", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({ error: { status: 404 } }, 404);
    });

    await expect(
      provider.getAlbum({ albumId: "1weenld61qoidwYuZ1GESA", userId }),
    ).rejects.toMatchObject({ category: "not_found" });
  });

  it("surfaces Spotify's own refusal text on a 403 instead of a generic failure", async () => {
    // Spotify answers 403 with a plain-text explanation when the account that
    // owns the app has no active Premium subscription. That sentence is the
    // entire diagnosis, so it has to reach the operator.
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return new Response(
        "Active premium subscription required for the owner of the app.",
        { status: 403 },
      );
    });

    const failure = await provider
      .search({ query: "miles", type: "artist", userId })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(DiscoveryProviderError);
    expect(failure).toMatchObject({
      category: "not_configured",
      retryable: false,
    });
    expect((failure as Error).message).toContain(
      "Active premium subscription required",
    );
  });

  it("includes the upstream status and reason on an unexpected failure", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse(
        { error: { message: "Service temporarily down" } },
        503,
      );
    });

    const failure = await provider
      .search({ query: "miles", type: "artist", userId })
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({
      category: "provider_unavailable",
      retryable: true,
    });
    expect((failure as Error).message).toContain("503");
    expect((failure as Error).message).toContain("Service temporarily down");
  });

  describe("transient failures", () => {
    const apiCalls = (calls: string[]) =>
      calls.filter((url) => url !== TOKEN_URL);

    it("retries a 5xx and returns the answer once Spotify recovers", async () => {
      let attempts = 0;
      const { provider, calls } = createProvider((url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        attempts += 1;
        return attempts < 3
          ? jsonResponse({ error: { message: "Bad gateway" } }, 502)
          : jsonResponse({ artists: { items: [milesArtist] } });
      });

      const results = await provider.search({
        query: "miles",
        type: "artist",
        userId,
      });

      expect(results.artists).toHaveLength(1);
      expect(apiCalls(calls)).toHaveLength(3);
    });

    it("retries a dropped connection or timeout", async () => {
      let attempts = 0;
      const { provider, calls } = createProvider((url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        attempts += 1;
        if (attempts === 1) throw new TypeError("fetch failed");
        return jsonResponse({ artists: { items: [milesArtist] } });
      });

      const results = await provider.search({
        query: "miles",
        type: "artist",
        userId,
      });

      expect(results.artists).toHaveLength(1);
      expect(apiCalls(calls)).toHaveLength(2);
    });

    it("gives up after maxRetries and reports the last failure", async () => {
      const { provider, calls } = createProvider(
        (url) =>
          url === TOKEN_URL
            ? jsonResponse(tokenBody)
            : jsonResponse({ error: { message: "Still down" } }, 503),
        { maxRetries: 1 },
      );

      const failure = await provider
        .search({ query: "miles", type: "artist", userId })
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({
        category: "provider_unavailable",
        retryable: true,
      });
      expect((failure as Error).message).toContain("Still down");
      expect(apiCalls(calls)).toHaveLength(2);
    });

    it("does not retry a rate limit, a rejection or an unknown album", async () => {
      for (const status of [429, 403, 404]) {
        const { provider, calls } = createProvider((url) =>
          url === TOKEN_URL
            ? jsonResponse(tokenBody)
            : jsonResponse({ error: { message: "no" } }, status),
        );

        await provider
          .getAlbum({ albumId: "1weenld61qoidwYuZ1GESA", userId })
          .catch(() => undefined);

        expect(apiCalls(calls), `status ${status}`).toHaveLength(1);
      }
    });
  });
});

const surrenderAlbum = {
  id: "3pEUJ0xkJ8tYQxVnWJvWx8",
  name: "Surrender",
  album_type: "album",
  artists: [{ id: "0kbYTNQb4Pb1rPbbaF0pT4", name: "RÜFÜS DU SOL" }],
  images: [{ url: "https://i.test/surrender-640.jpg" }],
  release_date: "2021-10-22",
  total_tracks: 12,
};

/** Requests to the API other than tokens and genre lookups, which have their own tests. */
function apiCalls(calls: string[]) {
  return calls
    .filter((url) => url !== TOKEN_URL && !isGenreLookup(url))
    .map((url) => new URL(url));
}

describe("createSpotifyDiscovery shared album cache", () => {
  it("serves every caller of one album from a single fetch", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse(kindOfBlueAlbum);
    });

    const [first, second] = await Promise.all([
      provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId }),
      provider.getAlbum({
        albumId: kindOfBlueAlbum.id,
        userId: "someone-else",
      }),
    ]);
    await provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId });

    expect(first.title).toBe("Kind of Blue");
    expect(second.title).toBe("Kind of Blue");
    // Two concurrent callers share one in-flight request; the third hits the cache.
    expect(apiCalls(calls)).toHaveLength(1);
  });

  it("keeps an album longer than a search, and drops it once its own TTL passes", async () => {
    let clock = 0;
    const { provider, calls } = createProvider(
      (url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        return jsonResponse(kindOfBlueAlbum);
      },
      {
        now: () => clock,
        cacheTtlMs: 1_000,
        albumCacheTtlMs: 5_000,
      },
    );

    await provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId });
    clock = 4_000;
    await provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId });
    expect(apiCalls(calls)).toHaveLength(1);

    clock = 5_001;
    await provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId });
    expect(apiCalls(calls)).toHaveLength(2);
  });

  it("remembers an album Spotify does not have, briefly", async () => {
    let clock = 0;
    const { provider, calls } = createProvider(
      (url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        return jsonResponse({ error: { status: 404 } }, 404);
      },
      { now: () => clock, notFoundCacheTtlMs: 1_000 },
    );

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(
        provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId }),
      ).rejects.toMatchObject({ category: "not_found" });
    }
    expect(apiCalls(calls)).toHaveLength(1);

    clock = 1_001;
    await expect(
      provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId }),
    ).rejects.toMatchObject({ category: "not_found" });
    expect(apiCalls(calls)).toHaveLength(2);
  });

  it("summarizes many albums with one batch request and fills the cache for getAlbum", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({ albums: [kindOfBlueAlbum, surrenderAlbum] });
    });

    const result = await provider.getAlbumSummaries({
      albumIds: [kindOfBlueAlbum.id, surrenderAlbum.id, kindOfBlueAlbum.id],
      maxFetches: 20,
      userId,
    });

    expect(result.pendingIds).toEqual([]);
    expect(result.missingIds).toEqual([]);
    expect(result.albums.map((album) => album.title).sort()).toEqual([
      "Kind of Blue",
      "Surrender",
    ]);
    expect(result.albums[0]).toMatchObject({
      coverUrl: expect.stringMatching(/^https:\/\/i\.test\//),
    });
    const [batch] = apiCalls(calls);
    expect(batch?.pathname).toBe("/v1/albums");
    expect(batch?.searchParams.get("ids")).toBe(
      `${kindOfBlueAlbum.id},${surrenderAlbum.id}`,
    );

    // The batch warmed the per-album cache that the album page reads.
    await provider.getAlbum({ albumId: surrenderAlbum.id, userId });
    expect(apiCalls(calls)).toHaveLength(1);
  });

  it("answers warm albums for free and only spends the budget on cold ones", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      if (url.includes("/albums?")) {
        const ids = new URL(url).searchParams.get("ids")?.split(",") ?? [];
        return jsonResponse({
          albums: ids.map((id) => ({ ...kindOfBlueAlbum, id })),
        });
      }
      return jsonResponse(kindOfBlueAlbum);
    });
    await provider.getAlbum({ albumId: kindOfBlueAlbum.id, userId });
    const before = apiCalls(calls).length;

    const cold = [
      "aaaaaaaaaaaaaaaaaaaaaa",
      "bbbbbbbbbbbbbbbbbbbbbb",
      "cccccccccccccccccccccc",
    ];
    const result = await provider.getAlbumSummaries({
      albumIds: [kindOfBlueAlbum.id, ...cold],
      maxFetches: 2,
      userId,
    });

    expect(result.albums.map((album) => album.id).sort()).toEqual(
      [kindOfBlueAlbum.id, cold[0], cold[1]].sort(),
    );
    expect(result.pendingIds).toEqual([cold[2]]);
    // One batch request for the two cold albums that fit the budget.
    expect(apiCalls(calls)).toHaveLength(before + 1);
  });

  it("reports an album the batch returns null for as missing, and remembers it", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({ albums: [kindOfBlueAlbum, null] });
    });
    const gone = "dddddddddddddddddddddd";

    const result = await provider.getAlbumSummaries({
      albumIds: [kindOfBlueAlbum.id, gone],
      maxFetches: 20,
      userId,
    });
    expect(result.albums).toHaveLength(1);
    expect(result.missingIds).toEqual([gone]);

    await provider.getAlbumSummaries({
      albumIds: [gone],
      maxFetches: 20,
      userId,
    });
    expect(apiCalls(calls)).toHaveLength(1);
  });

  it("treats a malformed ID as missing without a request", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      throw new Error("should not reach the API");
    });
    const result = await provider.getAlbumSummaries({
      albumIds: ["not-an-id"],
      maxFetches: 20,
      userId,
    });
    expect(result).toEqual({
      albums: [],
      pendingIds: [],
      missingIds: ["not-an-id"],
    });
    expect(calls).toHaveLength(0);
  });

  it("makes no request at all with a zero budget", async () => {
    const { provider, calls } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      throw new Error("should not reach the API");
    });
    const result = await provider.getAlbumSummaries({
      albumIds: [kindOfBlueAlbum.id],
      maxFetches: 0,
      userId,
    });
    expect(result.pendingIds).toEqual([kindOfBlueAlbum.id]);
    expect(calls).toHaveLength(0);
  });

  it("leaves albums pending, not failed, when Spotify rate limits the batch", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL) return jsonResponse(tokenBody);
      return jsonResponse({}, 429);
    });
    const result = await provider.getAlbumSummaries({
      albumIds: [kindOfBlueAlbum.id, surrenderAlbum.id],
      maxFetches: 20,
      userId,
    });
    expect(result.albums).toEqual([]);
    expect(result.pendingIds.sort()).toEqual(
      [kindOfBlueAlbum.id, surrenderAlbum.id].sort(),
    );
  });

  it("falls back to one request per album when the batch endpoint fails", async () => {
    const { provider, calls } = createProvider(
      (url) => {
        if (url === TOKEN_URL) return jsonResponse(tokenBody);
        const { pathname } = new URL(url);
        if (pathname === "/v1/albums") return jsonResponse({}, 502);
        return jsonResponse(
          pathname.endsWith(surrenderAlbum.id)
            ? surrenderAlbum
            : kindOfBlueAlbum,
        );
      },
      // This is about the fallback, not the retry that precedes it.
      { maxRetries: 0 },
    );
    const result = await provider.getAlbumSummaries({
      albumIds: [kindOfBlueAlbum.id, surrenderAlbum.id],
      maxFetches: 20,
      userId,
    });
    expect(result.albums.map((album) => album.title).sort()).toEqual([
      "Kind of Blue",
      "Surrender",
    ]);
    expect(result.pendingIds).toEqual([]);
    expect(apiCalls(calls)).toHaveLength(3);
  });

  it("still raises rejected credentials, which no later call would fix", async () => {
    const { provider } = createProvider((url) => {
      if (url === TOKEN_URL)
        return jsonResponse({ error: "invalid_client" }, 400);
      return jsonResponse({});
    });
    await expect(
      provider.getAlbumSummaries({
        albumIds: [kindOfBlueAlbum.id],
        maxFetches: 20,
        userId,
      }),
    ).rejects.toMatchObject({ category: "not_configured" });
  });
});

describe("createSpotifyDiscovery album genres", () => {
  const spotify = (url: string) => {
    if (url === TOKEN_URL) return jsonResponse(tokenBody);
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/artists")) {
      const ids = searchParams.get("ids")?.split(",") ?? [];
      return jsonResponse({
        artists: ids.map((id) => (id === milesArtist.id ? milesArtist : null)),
      });
    }
    if (pathname.endsWith("/search")) {
      return jsonResponse({ albums: { items: [kindOfBlueAlbum] } });
    }
    if (pathname.endsWith("/albums")) {
      return jsonResponse({ albums: [kindOfBlueAlbum] });
    }
    return jsonResponse({ ...kindOfBlueAlbum, genres: [] });
  };
  const lookups = (calls: string[]) =>
    calls.filter((url) => url !== TOKEN_URL && isGenreLookup(url));

  it("gives albums their artist's genres and looks each artist up once", async () => {
    const { provider, calls } = createProvider(spotify);

    const found = await provider.search({
      query: "kind of blue",
      type: "album",
      userId,
    });
    const detail = await provider.getAlbum({
      albumId: kindOfBlueAlbum.id,
      userId,
    });

    expect(found.albums[0]?.genres).toEqual(["jazz", "bebop"]);
    expect(detail.genres).toEqual(["jazz", "bebop"]);
    expect(lookups(calls)).toHaveLength(1);
  });

  it("adds genres to summaries only when asked", async () => {
    const { provider, calls } = createProvider(spotify);
    const ask = (includeGenres?: boolean) =>
      provider.getAlbumSummaries({
        albumIds: [kindOfBlueAlbum.id],
        maxFetches: 5,
        includeGenres,
        userId,
      });

    expect((await ask()).albums[0]).not.toHaveProperty("genres");
    expect(lookups(calls)).toHaveLength(0);
    expect((await ask(true)).albums[0]?.genres).toEqual(["jazz", "bebop"]);
  });

  it("still answers without genres when the lookup fails, and waits before retrying", async () => {
    let clock = 0;
    let down = true;
    const { provider, calls } = createProvider(
      (url) =>
        down && url !== TOKEN_URL && isGenreLookup(url)
          ? jsonResponse({ error: { status: 429 } }, 429)
          : spotify(url),
      { now: () => clock },
    );
    const genres = async (query: string) =>
      (await provider.search({ query, type: "album", userId })).albums[0]
        ?.genres;

    expect(await genres("one")).toBeUndefined();
    down = false;
    expect(await genres("two")).toBeUndefined();
    expect(lookups(calls)).toHaveLength(1);

    clock = 60_001;
    expect(await genres("three")).toEqual(["jazz", "bebop"]);
  });
});
