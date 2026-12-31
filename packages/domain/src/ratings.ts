/**
 * The pure rules for star ratings (ADR-0038, ADR-0039): how a user's ratings are
 * summarized and when a community average may be shown. Nothing here reads a
 * database or a provider. What ratings say about taste is in
 * `recommendations.ts`.
 */

export const RATING_MIN = 1;
export const RATING_MAX = 5;

/**
 * The fewest people who must have rated an album before its community average
 * is shown (ADR-0039). Below it, nothing about the album's ratings is shown —
 * not the average, and not the count — so a small group's ratings cannot be
 * read back, or a single person's inferred from how the average moved.
 */
export const COMMUNITY_MIN_RATERS = 5;

/** A 3 is neither praise nor complaint, so it says nothing about taste. */
export const NEUTRAL_RATING = 3;

export function isCommunityRatingVisible(raterCount: number): boolean {
  return raterCount >= COMMUNITY_MIN_RATERS;
}

/**
 * A damped average for ranking albums by community rating. A raw average lets
 * five fives outrank five hundred 4.8s, so an album's average is pulled toward
 * the average of every rating (`priorMean`) as if `priorWeight` more people
 * had given it that — little with many raters, a lot with few. Ordering only;
 * the number shown is always the plain average.
 */
export function communityScore(
  average: number,
  raterCount: number,
  priorMean: number,
  priorWeight = COMMUNITY_MIN_RATERS,
): number {
  const total = raterCount + priorWeight;
  return (raterCount / total) * average + (priorWeight / total) * priorMean;
}

/** One decimal, as in "4.3": the precision a handful of 1 to 5 votes supports. */
export function formatAverageRating(average: number): string {
  return average.toFixed(1);
}

export interface RatingSummary {
  count: number;
  /** `null` when nothing is rated. */
  average: number | null;
  /** Index 0 counts one-star ratings, index 4 counts five-star ones. */
  distribution: [number, number, number, number, number];
}

export function summarizeRatings(ratings: Iterable<number>): RatingSummary {
  const distribution: RatingSummary["distribution"] = [0, 0, 0, 0, 0];
  let count = 0;
  let total = 0;
  for (const rating of ratings) {
    if (
      !Number.isInteger(rating) ||
      rating < RATING_MIN ||
      rating > RATING_MAX
    ) {
      throw new RangeError(
        `A rating is a whole number from 1 to 5, got ${rating}.`,
      );
    }
    distribution[rating - 1] = (distribution[rating - 1] ?? 0) + 1;
    count += 1;
    total += rating;
  }
  return { count, average: count ? total / count : null, distribution };
}
