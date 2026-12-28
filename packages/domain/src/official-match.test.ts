import { describe, expect, it } from "vitest";

import {
  isOfficialLookupMemoFresh,
  OFFICIAL_LOOKUP_MEMO_MS,
  type OfficialMatchCandidate,
  pickOfficialAlbumMatch,
} from "./official-match.ts";

describe("isOfficialLookupMemoFresh", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it("believes a recent answer and forgets an old one", () => {
    expect(isOfficialLookupMemoFresh(ago(1_000), now)).toBe(true);
    expect(
      isOfficialLookupMemoFresh(ago(OFFICIAL_LOOKUP_MEMO_MS - 1), now),
    ).toBe(true);
    expect(isOfficialLookupMemoFresh(ago(OFFICIAL_LOOKUP_MEMO_MS), now)).toBe(
      false,
    );
  });

  it("is never fresh when no lookup has run", () => {
    expect(isOfficialLookupMemoFresh(null, now)).toBe(false);
    expect(isOfficialLookupMemoFresh(undefined, now)).toBe(false);
  });
});

function album(
  id: string,
  title: string,
  artist: string,
  overrides: Partial<OfficialMatchCandidate> = {},
): OfficialMatchCandidate {
  return {
    id,
    title,
    artist,
    albumType: "album",
    coverUrl: `https://i.scdn.co/image/${id}`,
    ...overrides,
  };
}

describe("pickOfficialAlbumMatch", () => {
  it("matches the same artist and title regardless of case and punctuation", () => {
    const match = pickOfficialAlbumMatch(
      { artist: "RÜFÜS DU SOL", title: "Surrender" },
      [album("a", "SURRENDER!", "Rüfüs Du Sol")],
    );
    expect(match?.id).toBe("a");
  });

  it("treats 'the' and '&'/'and' as the same artist", () => {
    expect(
      pickOfficialAlbumMatch(
        {
          artist: "King Gizzard & the Lizard Wizard",
          title: "Nonagon Infinity",
        },
        [album("a", "Nonagon Infinity", "King Gizzard And The Lizard Wizard")],
      )?.id,
    ).toBe("a");
    expect(
      pickOfficialAlbumMatch(
        { artist: "The Cage Elephant", title: "Neon Pill" },
        [album("a", "Neon Pill", "Cage Elephant")],
      )?.id,
    ).toBe("a");
  });

  it("ignores edition suffixes but prefers the exact title", () => {
    const candidates = [
      album("deluxe", "Infinity Overhead (Deluxe Edition)", "Minus the Bear"),
      album("plain", "Infinity Overhead", "Minus the Bear"),
      album(
        "remaster",
        "Infinity Overhead - Remastered 2020",
        "Minus the Bear",
      ),
    ];
    expect(
      pickOfficialAlbumMatch(
        { artist: "Minus the Bear", title: "Infinity Overhead" },
        candidates,
      )?.id,
    ).toBe("plain");
    expect(
      pickOfficialAlbumMatch(
        { artist: "Minus the Bear", title: "Infinity Overhead" },
        candidates.filter((candidate) => candidate.id !== "plain"),
      )?.id,
    ).toBe("deluxe");
  });

  it("does not strip a parenthetical that is part of the title", () => {
    expect(
      pickOfficialAlbumMatch(
        { artist: "Artist", title: "Songs (Live in Paris)" },
        [album("studio", "Songs", "Artist")],
      ),
    ).toBeNull();
  });

  it("returns nothing for a garbled title rather than the nearest album", () => {
    const match = pickOfficialAlbumMatch(
      {
        artist: "King Gizzard & the Lizard Wizard",
        title: 'Face Stabbed? No — likely "Teenage Gizzard"?',
      },
      [
        album("a", "Teenage Gizzard", "King Gizzard & The Lizard Wizard"),
        album("b", "Face Stabbed", "King Gizzard & The Lizard Wizard"),
      ],
    );
    expect(match).toBeNull();
  });

  it("requires the artist to agree, not just the title", () => {
    expect(
      pickOfficialAlbumMatch({ artist: "Someone Else", title: "Surrender" }, [
        album("a", "Surrender", "RÜFÜS DU SOL"),
      ]),
    ).toBeNull();
  });

  it("accepts any credited artist on a collaboration", () => {
    expect(
      pickOfficialAlbumMatch({ artist: "Amon Tobin", title: "ISAM" }, [
        album("a", "ISAM", "Amon Tobin, Guest Artist"),
      ])?.id,
    ).toBe("a");
  });

  it("skips candidates with no cover and prefers albums over singles", () => {
    const candidates = [
      album("single", "Surrender", "RÜFÜS DU SOL", { albumType: "single" }),
      album("nocover", "Surrender", "RÜFÜS DU SOL", { coverUrl: null }),
      album("album", "Surrender", "RÜFÜS DU SOL"),
    ];
    expect(
      pickOfficialAlbumMatch(
        { artist: "RÜFÜS DU SOL", title: "Surrender" },
        candidates,
      )?.id,
    ).toBe("album");
    expect(
      pickOfficialAlbumMatch(
        { artist: "RÜFÜS DU SOL", title: "Surrender" },
        candidates.slice(1, 2),
      ),
    ).toBeNull();
  });

  it("keeps the provider's order among equally good matches", () => {
    expect(
      pickOfficialAlbumMatch({ artist: "Artist", title: "Title" }, [
        album("first", "Title", "Artist"),
        album("second", "Title", "Artist"),
      ])?.id,
    ).toBe("first");
  });

  it("returns nothing for empty input", () => {
    expect(
      pickOfficialAlbumMatch({ artist: "", title: "Title" }, []),
    ).toBeNull();
    expect(
      pickOfficialAlbumMatch({ artist: "Artist", title: "!!!" }, [
        album("a", "Title", "Artist"),
      ]),
    ).toBeNull();
  });
});
