import { describe, expect, it } from "vitest";

import {
  buildTasteProfile,
  editionKey,
  genreMatch,
  pickVaried,
  scoreRecommendation,
  type TasteSignal,
} from "./recommendations.ts";

const signal = (
  artist: string,
  rating: number | null,
  genres: string[] = [],
  albumTitle = `${artist} album`,
): TasteSignal => ({
  artistId: artist,
  artistName: artist,
  albumTitle,
  genres,
  rating,
});

describe("buildTasteProfile", () => {
  it("likes artists rated above 3, best first, and remembers the ones rated below", () => {
    const profile = buildTasteProfile([
      signal("Four", 4),
      signal("Five", 5),
      signal("Neutral", 3),
      signal("Bad", 1),
    ]);
    expect(profile.artists.map((artist) => artist.artistName)).toEqual([
      "Five",
      "Four",
    ]);
    expect([...profile.dislikedArtistIds]).toEqual(["Bad"]);
  });

  it("counts a saved album for less than a 4, and a rating explains the liking first", () => {
    const profile = buildTasteProfile([
      signal("Saved", null),
      signal("Rated", 4),
      signal("Both", null, [], "Saved one"),
      signal("Both", 5, [], "Loved one"),
    ]);
    expect(profile.artists.map((artist) => artist.artistName)).toEqual([
      "Both",
      "Rated",
      "Saved",
    ]);
    expect(profile.artists[0]?.because).toEqual({
      albumTitle: "Loved one",
      rating: 5,
    });
    expect(profile.artists[2]?.because.rating).toBeNull();
  });

  it("scores genres from -1 to 1, ignoring case, and lowers those of disliked albums", () => {
    const profile = buildTasteProfile([
      signal("A", 5, ["Doom Metal", "sludge metal"]),
      signal("B", 4, ["doom metal"]),
      signal("C", 1, ["disco"]),
    ]);
    expect(profile.genres).toEqual(["Doom Metal", "sludge metal"]);
    expect(profile.genreScores.get("doom metal")).toBe(1);
    expect(profile.genreScores.get("sludge metal")).toBeCloseTo(2 / 3);
    expect(profile.genreScores.get("disco")).toBeCloseTo(-2 / 3);
  });

  it("is empty, not broken, with nothing to go on", () => {
    const profile = buildTasteProfile([]);
    expect(profile.artists).toEqual([]);
    expect(profile.genres).toEqual([]);
    expect(genreMatch(profile, ["jazz"])).toBe(0);
  });
});

describe("scoreRecommendation", () => {
  const profile = buildTasteProfile([
    signal("Loved", 5, ["doom metal"]),
    signal("Hated", 1, ["disco"]),
  ]);
  const score = (
    artistId: string,
    genres: string[],
    community: { average: number; count: number } | null = null,
  ) => scoreRecommendation(profile, { artistId, genres, community });

  it("ranks a loved artist over a matching genre over community praise alone", () => {
    const artist = score("Loved", ["doom metal"])!;
    const genre = score("New", ["doom metal"])!;
    const community = score("New", ["polka"], { average: 5, count: 500 })!;
    expect(artist).toBeGreaterThan(genre);
    expect(genre).toBeGreaterThan(community);
    expect(community).toBeGreaterThan(0);
  });

  it("lets the community raise and lower an album, more with more raters", () => {
    const alone = score("New", ["doom metal"])!;
    const few = score("New", ["doom metal"], { average: 4.8, count: 5 })!;
    const many = score("New", ["doom metal"], { average: 4.8, count: 200 })!;
    const panned = score("New", ["doom metal"], { average: 1.5, count: 200 })!;
    expect(few).toBeGreaterThan(alone);
    expect(many).toBeGreaterThan(few);
    expect(panned).toBeLessThan(alone);
  });

  it("never recommends a disliked artist, or an album nothing speaks for", () => {
    expect(
      score("Hated", ["doom metal"], { average: 5, count: 500 }),
    ).toBeNull();
    expect(score("New", ["polka"])).toBeNull();
    expect(score("New", ["disco"])).toBeNull();
  });
});

describe("pickVaried", () => {
  const entry = (item: string, artistId: string, score: number) => ({
    item,
    artistId,
    score,
  });

  it("mixes in other artists rather than listing the best one's albums first", () => {
    const picked = pickVaried(
      [
        entry("a1", "A", 0.8),
        entry("a2", "A", 0.8),
        entry("a3", "A", 0.8),
        entry("b1", "B", 0.5),
        entry("c1", "C", 0.3),
      ],
      { limit: 5 },
    );
    expect(picked).toEqual(["a1", "b1", "a2", "c1", "a3"]);
  });

  it("caps each artist and the whole list", () => {
    const many = Array.from({ length: 6 }, (_, i) => entry(`a${i}`, "A", 1));
    expect(pickVaried(many, { limit: 10 })).toHaveLength(3);
    expect(pickVaried(many, { limit: 2 })).toEqual(["a0", "a1"]);
  });
});

describe("editionKey", () => {
  it("reads editions of one album as the same title", () => {
    for (const title of [
      "Abbey Road",
      "Abbey Road (Remastered)",
      "Abbey Road (Super Deluxe Edition)",
      "Abbey Road [2019 Mix]",
      "Abbey Road - Remastered 2009",
      "Abbey  Road (50th Anniversary)",
    ]) {
      expect(editionKey(title), title).toBe("abbey road");
    }
  });

  it("keeps what makes it a different record", () => {
    expect(editionKey("Pulse (Live)")).toBe("pulse (live)");
    expect(editionKey("Miles - Live in Berlin")).toBe("miles - live in berlin");
    expect(editionKey("(Remastered)")).toBe("(remastered)");
  });
});
