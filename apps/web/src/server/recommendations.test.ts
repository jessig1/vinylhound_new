import { DiscoveryProviderError } from "@vinylhound/catalog";
import type { DiscoveryAlbum, DiscoveryArtist } from "@vinylhound/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  recommend,
  type CommunityRating,
  type RecommendationInput,
} from "./recommendations";

/** Spotify-shaped IDs: 22 base-62 characters. */
const id = (label: string) => label.padEnd(22, "0").slice(0, 22);

function album(
  label: string,
  artistLabel: string,
  genres: string[] = [],
  overrides: Partial<DiscoveryAlbum> = {},
): DiscoveryAlbum {
  return {
    id: id(label),
    title: `Album ${label}`,
    artist: `Artist ${artistLabel}`,
    artistIds: [id(artistLabel)],
    albumType: "album",
    releaseDate: "2010-01-01",
    releaseYear: 2010,
    totalTracks: 8,
    coverUrl: null,
    externalUrl: `https://open.spotify.com/album/${id(label)}`,
    genres,
    ...overrides,
  };
}

function artist(
  label: string,
  genres: string[] = [],
  popularity: number | null = 50,
): DiscoveryArtist {
  return {
    id: id(label),
    name: `Artist ${label}`,
    imageUrl: null,
    genres,
    popularity,
    externalUrl: `https://open.spotify.com/artist/${id(label)}`,
  };
}

interface World {
  rated?: Array<{ album: DiscoveryAlbum; rating: number }>;
  saved?: DiscoveryAlbum[];
  favorites?: DiscoveryAlbum[];
  community?: Record<string, CommunityRating>;
  /** What a text search answers, by exact query. */
  artistSearch?: Record<string, DiscoveryArtist[]>;
  albumSearch?: Record<string, DiscoveryAlbum[]>;
  /** What reading an artist by ID answers. */
  discographies?: Record<string, DiscoveryAlbum[]>;
  known?: string[];
}

function setup(world: World) {
  const rated = world.rated ?? [];
  const all = [
    ...rated.map((entry) => entry.album),
    ...(world.saved ?? []),
    ...(world.favorites ?? []),
  ];
  const getAlbumSummaries = vi.fn(
    async (request: { albumIds: readonly string[] }) => ({
      albums: all.filter((entry) => request.albumIds.includes(entry.id)),
      pendingIds: [],
      missingIds: [],
    }),
  );
  const getArtist = vi.fn(async ({ artistId }: { artistId: string }) => {
    const albums = world.discographies?.[artistId];
    if (!albums) throw new DiscoveryProviderError("not_found", false, "No.");
    return { artist: artist("any"), albums };
  });
  const search = vi.fn(
    async ({ query, type }: { query: string; type?: string }) => ({
      artists: type === "artist" ? (world.artistSearch?.[query] ?? []) : [],
      albums: type === "album" ? (world.albumSearch?.[query] ?? []) : [],
      tracks: [],
    }),
  );
  const input: RecommendationInput = {
    discovery: { getAlbumSummaries, getArtist, search },
    userId: "user-1",
    ratings: rated.map((entry) => ({
      spotifyAlbumId: entry.album.id,
      rating: entry.rating,
    })),
    savedAlbumIds: (world.saved ?? []).map((entry) => entry.id),
    communityAlbumIds: (world.favorites ?? []).map((entry) => entry.id),
    communityRatings: async (ids) =>
      new Map(
        ids.flatMap((entry) => {
          const found = world.community?.[entry];
          return found ? [[entry, found] as const] : [];
        }),
      ),
    filterKnown: async (ids) => {
      const known = [
        ...rated.map((entry) => entry.album.id),
        ...(world.saved ?? []).map((entry) => entry.id),
        ...(world.known ?? []),
      ];
      return new Set(ids.filter((entry) => known.includes(entry)));
    },
  };
  return { input, getAlbumSummaries, getArtist, search };
}

const titles = (result: { albums: Array<{ album: DiscoveryAlbum }> }) =>
  result.albums.map((entry) => entry.album.title);

describe("recommend", () => {
  it("asks Spotify nothing and says so when nothing is known", async () => {
    const { input, getAlbumSummaries, search } = setup({});
    const result = await recommend(input);
    expect(result).toEqual({
      status: "needs_ratings",
      albums: [],
      artists: [],
    });
    expect(getAlbumSummaries).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it("recommends other albums by a loved artist and says which album of theirs led to it", async () => {
    const loved = album("loved", "A", ["doom metal"]);
    const { input } = setup({
      rated: [{ album: loved, rating: 5 }],
      albumSearch: {
        'artist:"Artist A"': [
          loved,
          album("next", "A", ["doom metal"]),
          album("owned", "A", ["doom metal"]),
          album("single", "A", [], { albumType: "single" }),
          album("other", "Lookalike", ["doom metal"]),
        ],
      },
      known: [id("owned")],
    });
    const result = await recommend(input);
    expect(titles(result)).toEqual(["Album next"]);
    expect(result.albums[0]?.why).toEqual({
      artist: { albumTitle: "Album loved", rating: 5 },
      genres: ["doom metal"],
      community: null,
    });
  });

  it("reads the discography when a search by name finds only someone else", async () => {
    const { input, getArtist } = setup({
      rated: [{ album: album("loved", "A"), rating: 5 }],
      albumSearch: { 'artist:"Artist A"': [album("wrong", "Abrook")] },
      discographies: { [id("A")]: [album("right", "A")] },
    });
    expect(titles(await recommend(input))).toEqual(["Album right"]);
    expect(getArtist).toHaveBeenCalledTimes(1);
  });

  it("does not offer another edition of an album the user has, and picks the original of others", async () => {
    const { input } = setup({
      rated: [
        { album: album("ar", "A", [], { title: "Abbey Road" }), rating: 5 },
      ],
      albumSearch: {
        'artist:"Artist A"': [
          album("ar2", "A", [], { title: "Abbey Road (Super Deluxe Edition)" }),
          album("rv2", "A", [], {
            title: "Revolver (Remastered)",
            releaseDate: "2009-01-01",
          }),
          album("rv1", "A", [], {
            title: "Revolver",
            releaseDate: "1966-08-05",
          }),
        ],
      },
    });
    expect((await recommend(input)).albums.map((r) => r.album.id)).toEqual([
      id("rv1"),
    ]);
  });

  it("finds new artists by genre, keeping only those who carry it", async () => {
    const { input } = setup({
      rated: [{ album: album("loved", "A", ["doom metal"]), rating: 5 }],
      artistSearch: {
        "doom metal": [
          artist("Named", ["shoegaze"], 99),
          artist("A", ["doom metal"]),
          artist("Small", ["doom metal"], 10),
          artist("Big", ["Doom Metal"], 60),
        ],
      },
      albumSearch: {
        'artist:"Artist Big"': [album("big", "Big", ["doom metal"])],
      },
    });
    const result = await recommend(input);
    expect(result.artists.map((entry) => entry.artist.name)).toEqual([
      "Artist Big",
      "Artist Small",
    ]);
    expect(titles(result)).toEqual(["Album big"]);
    expect(result.albums[0]?.why).toMatchObject({
      artist: null,
      genres: ["doom metal"],
    });
  });

  it("raises an album the community rates highly above an equal one it does not", async () => {
    const { input } = setup({
      rated: [{ album: album("loved", "A", ["doom metal"]), rating: 5 }],
      artistSearch: {
        "doom metal": [
          artist("One", ["doom metal"]),
          artist("Two", ["doom metal"]),
        ],
      },
      albumSearch: {
        'artist:"Artist One"': [album("one", "One", ["doom metal"])],
        'artist:"Artist Two"': [album("two", "Two", ["doom metal"])],
      },
      community: { [id("two")]: { average: 4.8, count: 40 } },
    });
    const result = await recommend(input);
    expect(titles(result)).toEqual(["Album two", "Album one"]);
    expect(result.albums[0]?.why.community).toEqual({
      average: 4.8,
      count: 40,
    });
  });

  describe("the community's place among the albums shown first", () => {
    // Eight new-artist albums that match both favorite genres outscore a
    // favorite five people rated that matches one of its three.
    const names = ["B", "C", "D", "E"];
    const world = (favorite: DiscoveryAlbum, average = 4.4): World => ({
      rated: [
        { album: album("loved", "A", ["doom metal", "sludge"]), rating: 5 },
      ],
      artistSearch: {
        "doom metal": names.map((name) =>
          artist(name, ["doom metal", "sludge"]),
        ),
      },
      albumSearch: Object.fromEntries(
        names.map((name) => [
          `artist:"Artist ${name}"`,
          [1, 2].map((n) =>
            album(`${name}${n}`, name, ["doom metal", "sludge"]),
          ),
        ]),
      ),
      favorites: [favorite],
      community: { [favorite.id]: { average, count: 5 } },
    });

    it("goes to a favorite that fits the user's taste, listed once", async () => {
      const { input } = setup(
        world(album("fav", "F", ["doom metal", "pop", "rock"])),
      );
      const result = titles(await recommend(input));
      expect(result.indexOf("Album fav")).toBe(5);
      expect(result).toHaveLength(9);
      expect(new Set(result).size).toBe(9);
    });

    it("is not given to a favorite outside the user's taste, or one rated poorly", async () => {
      const outside = setup(world(album("fav", "F", ["pop"])));
      expect(titles(await recommend(outside.input)).indexOf("Album fav")).toBe(
        8,
      );

      const poor = setup(
        world(album("fav", "F", ["doom metal", "pop", "rock"]), 2.5),
      );
      expect(titles(await recommend(poor.input)).indexOf("Album fav")).toBe(8);
    });
  });

  it("starts from community favorites for someone who has rated nothing", async () => {
    const favorite = album("fav", "F", ["jazz"]);
    const { input } = setup({
      favorites: [favorite],
      community: { [favorite.id]: { average: 4.6, count: 12 } },
    });
    const result = await recommend(input);
    expect(result.status).toBe("ready");
    expect(titles(result)).toEqual(["Album fav"]);
  });

  it("learns from saved albums, and never recommends a disliked artist", async () => {
    const hatedFavorite = album("hit", "H", ["jazz"]);
    const { input } = setup({
      saved: [album("saved", "S", ["jazz"])],
      rated: [{ album: album("hated", "H", ["disco"]), rating: 1 }],
      favorites: [hatedFavorite],
      community: { [hatedFavorite.id]: { average: 5, count: 90 } },
      albumSearch: { 'artist:"Artist S"': [album("more", "S", ["jazz"])] },
    });
    const result = await recommend(input);
    expect(titles(result)).toEqual(["Album more"]);
    expect(result.albums[0]?.why.artist?.rating).toBeNull();
  });

  it("raises a failure to read the user's albums, and absorbs later ones", async () => {
    const world: World = {
      rated: [{ album: album("loved", "A", ["doom metal"]), rating: 5 }],
      albumSearch: { 'artist:"Artist A"': [album("next", "A")] },
    };
    const down = new DiscoveryProviderError("rate_limit", true, "Slow down.");

    const first = setup(world);
    first.getAlbumSummaries.mockRejectedValueOnce(down);
    await expect(recommend(first.input)).rejects.toBe(down);

    const second = setup(world);
    second.search.mockImplementationOnce(
      second.search.getMockImplementation()!,
    );
    second.search.mockRejectedValueOnce(down);
    expect(titles(await recommend(second.input))).toEqual(["Album next"]);

    const third = setup(world);
    third.search.mockRejectedValue(new Error("a bug"));
    await expect(recommend(third.input)).rejects.toThrow("a bug");
  });
});
