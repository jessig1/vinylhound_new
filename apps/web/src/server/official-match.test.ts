import { describe, expect, it, vi } from "vitest";

import {
  DiscoveryProviderError,
  type DiscoveryProvider,
} from "@vinylhound/catalog";
import type { DiscoveryAlbum, LibraryItemResult } from "@vinylhound/contracts";

import {
  lookupOfficialMatch,
  OfficialMatchUnavailableError,
  toOfficialMatch,
} from "./official-match";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const SURRENDER_ID = "3pEUJ0xkJ8tYQxVnWJvWx8";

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

function item(
  release: Partial<LibraryItemResult["release"]> = {},
): Pick<LibraryItemResult, "release"> {
  return {
    release: {
      id: "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e09",
      artist: "RÜFÜS DU SOL",
      title: "Surrender",
      releaseYear: null,
      label: null,
      catalogNumber: null,
      barcode: null,
      releaseDate: null,
      country: null,
      format: null,
      packaging: null,
      releaseStatus: null,
      catalogReference: null,
      ...release,
    },
  };
}

function provider(overrides: Partial<DiscoveryProvider>): DiscoveryProvider {
  return {
    search: vi.fn(),
    getArtist: vi.fn(),
    getAlbum: vi.fn(),
    ...overrides,
  } as DiscoveryProvider;
}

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

describe("lookupOfficialMatch", () => {
  it("searches a scanned record by artist and title and takes a confident match", async () => {
    const search = vi.fn().mockResolvedValue({
      artists: [],
      tracks: [],
      albums: [
        album({ id: "7yBcSzHaSQ1ymaVFLZoGnc", title: "Other Album" }),
        album(),
      ],
    });
    const match = await lookupOfficialMatch(
      provider({ search }),
      "user-1",
      item(),
      NOW,
    );
    expect(match?.albumId).toBe(SURRENDER_ID);
    expect(search).toHaveBeenCalledWith({
      query: "RÜFÜS DU SOL Surrender",
      type: "album",
      limit: 10,
      userId: "user-1",
    });
  });

  it("finds nothing when the title does not agree, so the photo stays", async () => {
    const search = vi.fn().mockResolvedValue({
      artists: [],
      tracks: [],
      albums: [album({ title: "Surrender (Live)" })],
    });
    expect(
      await lookupOfficialMatch(provider({ search }), "user-1", item(), NOW),
    ).toBeNull();
  });

  it("reads the exact album for a record saved from Spotify instead of searching", async () => {
    const getAlbum = vi.fn().mockResolvedValue({ ...album(), tracks: [] });
    const search = vi.fn();
    const match = await lookupOfficialMatch(
      provider({ getAlbum, search }),
      "user-1",
      item({
        title: "A different spelling",
        catalogReference: {
          provider: "spotify",
          releaseGroupId: SURRENDER_ID,
          releaseId: null,
          sourceUrl: `https://open.spotify.com/album/${SURRENDER_ID}`,
          fetchedAt: "2026-12-01T00:00:00.000Z",
        },
      }),
      NOW,
    );
    expect(match?.albumId).toBe(SURRENDER_ID);
    expect(getAlbum).toHaveBeenCalledWith({
      albumId: SURRENDER_ID,
      userId: "user-1",
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("treats an album the provider no longer has as no match", async () => {
    const getAlbum = vi
      .fn()
      .mockRejectedValue(
        new DiscoveryProviderError("not_found", false, "gone"),
      );
    expect(
      await lookupOfficialMatch(
        provider({ getAlbum }),
        "user-1",
        item({
          catalogReference: {
            provider: "spotify",
            releaseGroupId: SURRENDER_ID,
            releaseId: null,
            sourceUrl: `https://open.spotify.com/album/${SURRENDER_ID}`,
            fetchedAt: "2026-12-01T00:00:00.000Z",
          },
        }),
        NOW,
      ),
    ).toBeNull();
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
      const failure = await lookupOfficialMatch(
        provider({ search }),
        "user-1",
        item(),
        NOW,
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
      lookupOfficialMatch(provider({ search }), "user-1", item(), NOW),
    ).rejects.toBeInstanceOf(OfficialMatchUnavailableError);
  });
});
