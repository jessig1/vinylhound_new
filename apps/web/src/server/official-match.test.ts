import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DiscoveryProviderError,
  type DiscoveryAlbumSummaries,
  type DiscoveryProvider,
} from "@vinylhound/catalog";
import type { DiscoveryAlbum, LibraryItemResult } from "@vinylhound/contracts";

// A stateful stand-in for the album and library tables: enough to exercise the
// real resolver against "who linked what" without a database. The repository's
// own SQL is covered by the database integration tests.
const fake = vi.hoisted(() => {
  const MEMO_MS = 30 * 24 * 60 * 60 * 1_000;
  interface AlbumRow {
    artist: string;
    title: string;
    spotifyAlbumId: string | null;
    checkedAt: Date | null;
    reference: string | null;
  }
  interface ItemRow {
    userId: string;
    albumId: string;
    unlinkedAt: Date | null;
  }
  const albums = new Map<string, AlbumRow>();
  const items = new Map<string, ItemRow>();
  const writes: string[] = [];

  function read(userId: string, itemId: string) {
    const item = items.get(itemId);
    const album = item && albums.get(item.albumId);
    if (!item || !album || item.userId !== userId) return null;
    const linked = item.unlinkedAt ? null : album.spotifyAlbumId;
    const fresh =
      album.checkedAt && Date.now() - album.checkedAt.getTime() < MEMO_MS;
    const checkedAt =
      item.unlinkedAt ?? (linked === null && fresh ? album.checkedAt : null);
    return {
      id: itemId,
      list: "collection" as const,
      notes: null,
      release: {
        id: "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e09",
        artist: album.artist,
        title: album.title,
        releaseYear: null,
        label: null,
        catalogNumber: null,
        barcode: null,
        releaseDate: null,
        country: null,
        format: null,
        packaging: null,
        releaseStatus: null,
        catalogReference: album.reference
          ? {
              provider: "spotify" as const,
              releaseGroupId: album.reference,
              releaseId: null,
              sourceUrl: `https://open.spotify.com/album/${album.reference}`,
              fetchedAt: "2026-12-01T00:00:00.000Z",
            }
          : null,
      },
      copyCount: 0,
      copies: [],
      confirmedFromScanId: null,
      coverImage: null,
      albumId: item.albumId,
      officialAlbumId: linked,
      officialMatch: null,
      officialMatchCheckedAt: checkedAt ? checkedAt.toISOString() : null,
      favoritedAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
  }

  return { albums, items, writes, read };
});

vi.mock("@vinylhound/database", () => ({
  getLibraryItemsByIdForUser: vi.fn(
    async (
      _core: unknown,
      _scan: unknown,
      input: { userId: string; itemIds: string[] },
    ) =>
      new Map(
        input.itemIds.flatMap((id) => {
          const item = fake.read(input.userId, id);
          return item ? [[id, item] as const] : [];
        }),
      ),
  ),
  getLibraryItemForUser: vi.fn(
    async (
      _core: unknown,
      _scan: unknown,
      input: { userId: string; itemId: string },
    ) => {
      const item = fake.read(input.userId, input.itemId);
      if (!item) throw new Error("not found");
      return item;
    },
  ),
  linkAlbumToSpotifyAlbum: vi.fn(
    async (
      _core: unknown,
      input: { albumId: string; spotifyAlbumId: string },
    ) => {
      fake.writes.push(`link:${input.albumId}:${input.spotifyAlbumId}`);
      const album = fake.albums.get(input.albumId)!;
      // Mirrors the real write: only while the album has no link.
      album.spotifyAlbumId ??= input.spotifyAlbumId;
      album.checkedAt = new Date();
      return album.spotifyAlbumId;
    },
  ),
  recordOfficialLookupMiss: vi.fn(
    async (_core: unknown, input: { albumId: string }) => {
      fake.writes.push(`miss:${input.albumId}`);
      const album = fake.albums.get(input.albumId)!;
      if (!album.spotifyAlbumId) album.checkedAt = new Date();
    },
  ),
  setLibraryItemOfficialUnlinked: vi.fn(
    async (
      _core: unknown,
      _scan: unknown,
      input: { userId: string; itemId: string; unlinked: boolean },
    ) => {
      fake.items.get(input.itemId)!.unlinkedAt = input.unlinked
        ? new Date()
        : null;
      return fake.read(input.userId, input.itemId)!;
    },
  ),
}));

import {
  hydrateOfficialMatches,
  lookAgainForOfficialAlbum,
  lookupOfficialAlbum,
  OfficialMatchUnavailableError,
  resolveUncheckedOfficialMatches,
  toOfficialMatch,
  withOfficialMatches,
  withPlaylistOfficialMatches,
} from "./official-match";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const SURRENDER_ID = "3pEUJ0xkJ8tYQxVnWJvWx8";
const OTHER_ID = "7yBcSzHaSQ1ymaVFLZoGnc";
const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ALICES_ITEM = "11111111-1111-4111-8111-111111111111";
const BOBS_ITEM = "22222222-2222-4222-8222-222222222222";
const ALBUM = "99999999-9999-4999-8999-999999999999";

function album(overrides: Partial<DiscoveryAlbum> = {}): DiscoveryAlbum {
  return {
    id: SURRENDER_ID,
    title: "Surrender",
    artist: "RÜFÜS DU SOL",
    artistIds: [],
    albumType: "album",
    releaseDate: "2021-10-22",
    releaseYear: 2021,
    totalTracks: 12,
    coverUrl: "https://i.scdn.co/image/ab67616d0000b273surrender",
    externalUrl: `https://open.spotify.com/album/${SURRENDER_ID}`,
    ...overrides,
  };
}

function provider(overrides: Partial<DiscoveryProvider>): DiscoveryProvider {
  return {
    search: vi.fn(),
    getArtist: vi.fn(),
    getAlbum: vi.fn(),
    getAlbumSummaries: vi.fn(),
    ...overrides,
  } as DiscoveryProvider;
}

function searchFinding(...albums: DiscoveryAlbum[]) {
  return vi.fn().mockResolvedValue({ artists: [], tracks: [], albums });
}

function summaries(
  found: DiscoveryAlbum[],
  rest: Partial<{
    pendingIds: string[];
    missingIds: string[];
  }> = {},
) {
  return vi.fn().mockResolvedValue({
    albums: found,
    pendingIds: [],
    missingIds: [],
    ...rest,
  });
}

function context(discovery: DiscoveryProvider | null) {
  return {
    database: { core: {}, scan: {} },
    discovery,
  } as unknown as Parameters<typeof resolveUncheckedOfficialMatches>[0];
}

function seedAlbum(
  fields: Partial<{
    spotifyAlbumId: string | null;
    checkedAt: Date | null;
    reference: string | null;
    title: string;
  }> = {},
) {
  fake.albums.set(ALBUM, {
    artist: "RÜFÜS DU SOL",
    title: "Surrender",
    spotifyAlbumId: null,
    checkedAt: null,
    reference: null,
    ...fields,
  });
}

function seedItem(id: string, userId: string, unlinkedAt: Date | null = null) {
  fake.items.set(id, { userId, albumId: ALBUM, unlinkedAt });
}

beforeEach(() => {
  fake.albums.clear();
  fake.items.clear();
  fake.writes.length = 0;
});

describe("toOfficialMatch", () => {
  it("keeps the provider's own cover and page", () => {
    expect(toOfficialMatch(album(), NOW)).toEqual({
      provider: "spotify",
      albumId: SURRENDER_ID,
      coverUrl: "https://i.scdn.co/image/ab67616d0000b273surrender",
      sourceUrl: `https://open.spotify.com/album/${SURRENDER_ID}`,
      matchedAt: "2026-12-18T12:00:00.000Z",
    });
  });

  it("is not a match without a cover", () => {
    expect(toOfficialMatch(album({ coverUrl: null }), NOW)).toBeNull();
  });
});

describe("lookupOfficialAlbum", () => {
  const record = () => fake.read(ALICE, ALICES_ITEM)!;

  beforeEach(() => {
    seedAlbum();
    seedItem(ALICES_ITEM, ALICE);
  });

  it("searches by artist and title and takes a confident match", async () => {
    const search = searchFinding(
      album({ id: OTHER_ID, title: "Other Album" }),
      album(),
    );
    const found = await lookupOfficialAlbum(
      provider({ search }),
      ALICE,
      record(),
    );
    expect(found?.id).toBe(SURRENDER_ID);
    expect(search).toHaveBeenCalledWith({
      query: "RÜFÜS DU SOL Surrender",
      type: "album",
      limit: 10,
      userId: ALICE,
    });
  });

  it("finds nothing when the title does not agree, so the record stays custom", async () => {
    const search = searchFinding(album({ title: "Surrender (Live)" }));
    expect(
      await lookupOfficialAlbum(provider({ search }), ALICE, record()),
    ).toBeNull();
  });

  it("verifies a Spotify reference by name instead of trusting it", async () => {
    seedAlbum({ reference: SURRENDER_ID });
    const getAlbum = vi.fn().mockResolvedValue({ ...album(), tracks: [] });
    const search = vi.fn();
    const found = await lookupOfficialAlbum(
      provider({ getAlbum, search }),
      ALICE,
      record(),
    );
    expect(found?.id).toBe(SURRENDER_ID);
    expect(getAlbum).toHaveBeenCalledWith({
      albumId: SURRENDER_ID,
      userId: ALICE,
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("does not link a reference whose album disagrees with the record by name", async () => {
    // A client-sent reference must never pin everyone's copy of "Surrender" to
    // some other album: it falls back to a search, which finds nothing here.
    seedAlbum({ reference: OTHER_ID });
    const getAlbum = vi.fn().mockResolvedValue({
      ...album({ id: OTHER_ID, title: "Other" }),
      tracks: [],
    });
    const search = searchFinding();
    expect(
      await lookupOfficialAlbum(
        provider({ getAlbum, search }),
        ALICE,
        record(),
      ),
    ).toBeNull();
    expect(search).toHaveBeenCalledOnce();
  });

  it("falls back to a search when the referenced album no longer exists", async () => {
    seedAlbum({ reference: SURRENDER_ID });
    const getAlbum = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("not_found", false, "gone"),
      );
    const search = searchFinding(album());
    const found = await lookupOfficialAlbum(
      provider({ getAlbum, search }),
      ALICE,
      record(),
    );
    expect(found?.id).toBe(SURRENDER_ID);
  });

  it.each([
    ["rate_limit", "other"],
    ["provider_unavailable", "other"],
    ["invalid_response", "other"],
    ["not_configured", "not_configured"],
  ] as const)(
    "reports a %s failure as retryable, never as 'no match'",
    async (category, expected) => {
      const search = vi
        .fn()
        .mockRejectedValue(new DiscoveryProviderError(category, true, "boom"));
      const failure = await lookupOfficialAlbum(
        provider({ search }),
        ALICE,
        record(),
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(OfficialMatchUnavailableError);
      expect((failure as OfficialMatchUnavailableError).category).toBe(
        expected,
      );
    },
  );

  it("reports an unexpected error as retryable too", async () => {
    const search = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    await expect(
      lookupOfficialAlbum(provider({ search }), ALICE, record()),
    ).rejects.toBeInstanceOf(OfficialMatchUnavailableError);
  });
});

describe("hydrateOfficialMatches", () => {
  beforeEach(() => {
    seedAlbum({ spotifyAlbumId: SURRENDER_ID, checkedAt: NOW });
    seedItem(ALICES_ITEM, ALICE);
  });

  const options = { maxFetches: 0, timeoutMs: 1_000, now: NOW };

  it("fills in the cover of a linked record from the shared cache", async () => {
    const getAlbumSummaries = summaries([album()]);
    const { items, discoveryAvailable } = await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      options,
    );
    expect(discoveryAvailable).toBe(true);
    expect(items[0]?.officialMatch).toEqual(toOfficialMatch(album(), NOW));
    expect(items[0]?.officialMatchCheckedAt).toBe(NOW.toISOString());
    expect(getAlbumSummaries).toHaveBeenCalledWith({
      albumIds: [SURRENDER_ID],
      maxFetches: 0,
      userId: ALICE,
    });
  });

  it("asks once per album however many records share it", async () => {
    seedItem(BOBS_ITEM, ALICE);
    const getAlbumSummaries = summaries([album()]);
    const { items } = await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!, fake.read(ALICE, BOBS_ITEM)!],
      options,
    );
    expect(items.every((item) => item.officialMatch)).toBe(true);
    expect(getAlbumSummaries).toHaveBeenCalledOnce();
    expect(getAlbumSummaries.mock.calls[0]?.[0].albumIds).toEqual([
      SURRENDER_ID,
    ]);
  });

  it("leaves a record still unchecked while the cache is cold", async () => {
    const getAlbumSummaries = summaries([], { pendingIds: [SURRENDER_ID] });
    const { items } = await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      options,
    );
    expect(items[0]?.officialMatch).toBeNull();
    expect(items[0]?.officialMatchCheckedAt).toBeNull();
  });

  it("settles an album the provider no longer has, so nobody asks again", async () => {
    const { items } = await hydrateOfficialMatches(
      context(
        provider({
          getAlbumSummaries: summaries([], { missingIds: [SURRENDER_ID] }),
        }),
      ),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      options,
    );
    expect(items[0]?.officialMatch).toBeNull();
    expect(items[0]?.officialMatchCheckedAt).toBe(NOW.toISOString());
  });

  it("does not call the provider for a custom entry or a record the user hid", async () => {
    seedItem(BOBS_ITEM, ALICE, NOW);
    seedAlbum({ spotifyAlbumId: null });
    const getAlbumSummaries = summaries([]);
    await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!, fake.read(ALICE, BOBS_ITEM)!],
      options,
    );
    expect(getAlbumSummaries).not.toHaveBeenCalled();
  });

  it("reports an unconfigured provider as unavailable and changes nothing", async () => {
    const getAlbumSummaries = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("not_configured", false, "no"),
      );
    const result = await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      options,
    );
    expect(result.discoveryAvailable).toBe(false);
    expect(result.items[0]?.officialMatch).toBeNull();
  });

  it("swallows a transient provider failure rather than failing the page", async () => {
    const getAlbumSummaries = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("rate_limit", true, "slow"),
      );
    const result = await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      options,
    );
    expect(result.discoveryAvailable).toBe(true);
    expect(result.items[0]?.officialMatchCheckedAt).toBeNull();
  });

  it("stops waiting on a slow provider so a page render is not held up", async () => {
    const getAlbumSummaries = vi.fn(
      () => new Promise<DiscoveryAlbumSummaries>(() => {}),
    );
    const started = Date.now();
    const result = await hydrateOfficialMatches(
      context(provider({ getAlbumSummaries })),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      { ...options, timeoutMs: 20 },
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result.items[0]?.officialMatch).toBeNull();
  });

  it("is a no-op with no discovery provider at all", async () => {
    const result = await hydrateOfficialMatches(
      context(null),
      ALICE,
      [fake.read(ALICE, ALICES_ITEM)!],
      options,
    );
    expect(result.discoveryAvailable).toBe(false);
    expect(result.items).toHaveLength(1);
  });

  it("hydrates the records inside a playlist and keeps its other fields", async () => {
    const playlist = {
      id: "p",
      name: "Night drive",
      entries: [
        { id: "e1", position: 1, item: fake.read(ALICE, ALICES_ITEM)! },
      ],
    };
    const result = await withPlaylistOfficialMatches(
      context(provider({ getAlbumSummaries: summaries([album()]) })),
      ALICE,
      playlist,
    );
    expect(result.name).toBe("Night drive");
    const hydrated: LibraryItemResult | undefined = result.entries[0]?.item;
    expect(hydrated?.officialMatch?.albumId).toBe(SURRENDER_ID);
  });

  it("reads the cache only when rendering a page", async () => {
    const getAlbumSummaries = summaries([album()]);
    await withOfficialMatches(context(provider({ getAlbumSummaries })), ALICE, [
      fake.read(ALICE, ALICES_ITEM)!,
    ]);
    expect(getAlbumSummaries.mock.calls[0]?.[0].maxFetches).toBe(0);
  });
});

describe("resolveUncheckedOfficialMatches", () => {
  beforeEach(() => {
    seedAlbum();
    seedItem(ALICES_ITEM, ALICE);
    seedItem(BOBS_ITEM, BOB);
  });

  it("answers a second user from the first user's lookup, with no provider search", async () => {
    const search = searchFinding(album());
    const discovery = provider({
      search,
      getAlbumSummaries: summaries([album()]),
    });

    const first = await resolveUncheckedOfficialMatches(
      context(discovery),
      ALICE,
      [ALICES_ITEM],
    );
    expect(first.items[0]?.officialMatch?.albumId).toBe(SURRENDER_ID);
    expect(search).toHaveBeenCalledOnce();

    const second = await resolveUncheckedOfficialMatches(
      context(discovery),
      BOB,
      [BOBS_ITEM],
    );
    expect(second.items[0]?.officialMatch?.albumId).toBe(SURRENDER_ID);
    expect(search).toHaveBeenCalledOnce();
    expect(fake.writes).toEqual([`link:${ALBUM}:${SURRENDER_ID}`]);
  });

  it("looks an album up once for several records on it", async () => {
    seedItem("33333333-3333-4333-8333-333333333333", ALICE);
    const search = searchFinding(album());
    await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries: summaries([album()]) })),
      ALICE,
      [ALICES_ITEM, "33333333-3333-4333-8333-333333333333"],
    );
    expect(search).toHaveBeenCalledOnce();
  });

  it("remembers 'nothing there' for everyone, so the next user does not search again", async () => {
    const search = searchFinding();
    const discovery = provider({ search, getAlbumSummaries: summaries([]) });

    const first = await resolveUncheckedOfficialMatches(
      context(discovery),
      ALICE,
      [ALICES_ITEM],
    );
    // Settled with no match: the record keeps the user's photo, and is a date
    // rather than "due" so the page does not ask again.
    expect(first.items[0]?.officialMatch).toBeNull();
    expect(first.items[0]?.officialMatchCheckedAt).not.toBeNull();

    const second = await resolveUncheckedOfficialMatches(
      context(discovery),
      BOB,
      [BOBS_ITEM],
    );
    expect(second.items).toEqual([]);
    expect(search).toHaveBeenCalledOnce();
    expect(fake.writes).toEqual([`miss:${ALBUM}`]);
  });

  it("looks again once the 'nothing there' memo has aged out", async () => {
    seedAlbum({ checkedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1_000) });
    const search = searchFinding(album());
    await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries: summaries([album()]) })),
      ALICE,
      [ALICES_ITEM],
    );
    expect(search).toHaveBeenCalledOnce();
    expect(fake.albums.get(ALBUM)?.spotifyAlbumId).toBe(SURRENDER_ID);
  });

  it("writes nothing and stops when the provider fails, leaving the album due", async () => {
    const search = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("rate_limit", true, "slow"),
      );
    const result = await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries: summaries([]) })),
      ALICE,
      [ALICES_ITEM],
    );
    expect(result).toEqual({ items: [], discoveryAvailable: true });
    expect(fake.writes).toEqual([]);
    expect(fake.read(ALICE, ALICES_ITEM)?.officialMatchCheckedAt).toBeNull();
  });

  it("reports an unconfigured provider as unavailable", async () => {
    const search = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("not_configured", false, "no"),
      );
    const result = await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries: summaries([]) })),
      ALICE,
      [ALICES_ITEM],
    );
    expect(result.discoveryAvailable).toBe(false);
    expect(fake.writes).toEqual([]);
  });

  it("does nothing, and says why, with no discovery provider", async () => {
    expect(
      await resolveUncheckedOfficialMatches(context(null), ALICE, [
        ALICES_ITEM,
      ]),
    ).toEqual({ items: [], discoveryAvailable: false });
  });

  it("ignores records the user does not own", async () => {
    const search = searchFinding(album());
    const result = await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries: summaries([album()]) })),
      ALICE,
      [BOBS_ITEM],
    );
    expect(result.items).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });

  it("leaves a record the user hid alone, even though its album is linked", async () => {
    seedAlbum({ spotifyAlbumId: SURRENDER_ID, checkedAt: NOW });
    seedItem(ALICES_ITEM, ALICE, NOW);
    const search = searchFinding(album());
    const getAlbumSummaries = summaries([album()]);
    const result = await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries })),
      ALICE,
      [ALICES_ITEM],
    );
    expect(result.items).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    expect(getAlbumSummaries).not.toHaveBeenCalled();
  });

  it("fills the cover of an already-linked record without searching", async () => {
    seedAlbum({ spotifyAlbumId: SURRENDER_ID, checkedAt: NOW });
    const search = vi.fn();
    const getAlbumSummaries = summaries([album()]);
    const result = await resolveUncheckedOfficialMatches(
      context(provider({ search, getAlbumSummaries })),
      BOB,
      [BOBS_ITEM],
    );
    expect(result.items[0]?.officialMatch?.albumId).toBe(SURRENDER_ID);
    expect(search).not.toHaveBeenCalled();
    expect(getAlbumSummaries.mock.calls[0]?.[0].maxFetches).toBeGreaterThan(0);
  });

  it("does not report a record whose cover the cache could not fill yet", async () => {
    seedAlbum({ spotifyAlbumId: SURRENDER_ID, checkedAt: NOW });
    const result = await resolveUncheckedOfficialMatches(
      context(
        provider({
          getAlbumSummaries: summaries([], { pendingIds: [SURRENDER_ID] }),
        }),
      ),
      BOB,
      [BOBS_ITEM],
    );
    expect(result.items).toEqual([]);
  });
});

describe("lookAgainForOfficialAlbum", () => {
  beforeEach(() => {
    seedItem(ALICES_ITEM, ALICE, NOW);
  });

  it("restores a hidden record whose album is linked, with no search", async () => {
    seedAlbum({ spotifyAlbumId: SURRENDER_ID, checkedAt: NOW });
    const search = vi.fn();
    const result = await lookAgainForOfficialAlbum(
      context(provider({ search, getAlbumSummaries: summaries([album()]) })),
      provider({ search }),
      ALICE,
      ALICES_ITEM,
    );
    expect(result.officialAlbumId).toBe(SURRENDER_ID);
    expect(result.officialMatch?.albumId).toBe(SURRENDER_ID);
    expect(search).not.toHaveBeenCalled();
  });

  it("looks up an unlinked album now, whatever the shared memo says", async () => {
    seedAlbum({ checkedAt: NOW });
    const search = searchFinding(album());
    const discovery = provider({
      search,
      getAlbumSummaries: summaries([album()]),
    });
    const result = await lookAgainForOfficialAlbum(
      context(discovery),
      discovery,
      ALICE,
      ALICES_ITEM,
    );
    expect(search).toHaveBeenCalledOnce();
    expect(result.officialAlbumId).toBe(SURRENDER_ID);
  });

  it("lets a provider failure reach the user who asked", async () => {
    seedAlbum({ checkedAt: NOW });
    const search = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("provider_unavailable", true, "down"),
      );
    const discovery = provider({ search });
    await expect(
      lookAgainForOfficialAlbum(
        context(discovery),
        discovery,
        ALICE,
        ALICES_ITEM,
      ),
    ).rejects.toBeInstanceOf(OfficialMatchUnavailableError);
  });
});
