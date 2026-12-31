import { describe, expect, it } from "vitest";

import {
  communityScore,
  COMMUNITY_MIN_RATERS,
  formatAverageRating,
  isCommunityRatingVisible,
  summarizeRatings,
} from "./ratings.ts";

describe("community visibility", () => {
  it("shows an average only once enough people have rated the album", () => {
    expect(COMMUNITY_MIN_RATERS).toBe(5);
    expect(isCommunityRatingVisible(0)).toBe(false);
    expect(isCommunityRatingVisible(COMMUNITY_MIN_RATERS - 1)).toBe(false);
    expect(isCommunityRatingVisible(COMMUNITY_MIN_RATERS)).toBe(true);
    expect(isCommunityRatingVisible(500)).toBe(true);
  });

  it("formats an average to one decimal", () => {
    expect(formatAverageRating(4)).toBe("4.0");
    expect(formatAverageRating(4.25)).toBe("4.3");
    expect(formatAverageRating(3.04)).toBe("3.0");
  });
});

describe("communityScore", () => {
  it("lets many raters outweigh a perfect average from few", () => {
    const fewFives = communityScore(5, 5, 3);
    const manyGood = communityScore(4.8, 50, 3);
    expect(manyGood).toBeGreaterThan(fewFives);
    // With equal raters the higher average still wins.
    expect(communityScore(4.5, 20, 3)).toBeGreaterThan(
      communityScore(4, 20, 3),
    );
  });

  it("approaches the plain average as raters grow, and the prior as they shrink", () => {
    expect(communityScore(4.2, 100_000, 3)).toBeCloseTo(4.2, 2);
    expect(communityScore(5, 0, 3)).toBe(3);
  });
});

describe("summarizeRatings", () => {
  it("summarizes nothing as no average", () => {
    expect(summarizeRatings([])).toEqual({
      count: 0,
      average: null,
      distribution: [0, 0, 0, 0, 0],
    });
  });

  it("counts, averages and distributes ratings", () => {
    const summary = summarizeRatings([5, 5, 4, 1, 3]);
    expect(summary.count).toBe(5);
    expect(summary.average).toBeCloseTo(3.6);
    expect(summary.distribution).toEqual([1, 0, 1, 1, 2]);
  });

  it("refuses a value that is not a whole rating from 1 to 5", () => {
    for (const bad of [0, 6, 2.5, Number.NaN]) {
      expect(() => summarizeRatings([bad])).toThrow(RangeError);
    }
  });
});
