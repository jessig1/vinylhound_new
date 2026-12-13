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
});
