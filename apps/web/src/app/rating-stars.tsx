import { LIBRARY_RATING_MAX } from "@vinylhound/contracts";

import { Icon } from "./ui";

/**
 * A rating shown read-only: five stars, the first `rating` of them filled. It
 * has no client code, so server-rendered pages and grids can use it freely. The
 * stars are decorative; the label carries the value for assistive technology.
 */
export function RatingStars({
  rating,
  size = 15,
}: {
  rating: number;
  size?: number;
}) {
  return (
    <span
      aria-label={`Rated ${rating} out of ${LIBRARY_RATING_MAX}`}
      className="rating-stars"
      role="img"
    >
      {Array.from({ length: LIBRARY_RATING_MAX }, (_, index) => (
        <span
          className={
            index < rating ? "rating-stars__star is-on" : "rating-stars__star"
          }
          key={index}
        >
          <Icon name="star" size={size} />
        </span>
      ))}
    </span>
  );
}
