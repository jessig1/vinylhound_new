"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  MAX_SAVED_ALBUM_LOOKUP,
  parseResponse,
  SpotifyAlbumRatingResponseSchema,
  SpotifyAlbumRatingsResponseSchema,
} from "@vinylhound/contracts";

import { readApiError, StarRating } from "../star-rating";

/** Rates, or with `null` clears, one Spotify album; answers with what is stored. */
async function putAlbumRating(
  albumId: string,
  rating: number | null,
): Promise<number | null> {
  const response = await fetch(`/api/v1/ratings/spotify-albums/${albumId}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rating }),
  });
  if (!response.ok) {
    throw await readApiError(response, "The rating could not be saved.");
  }
  return parseResponse(SpotifyAlbumRatingResponseSchema, await response.json())
    .rating;
}

/**
 * The signed-in user's own star rating of each Spotify album on screen, saved
 * or not (ADR-0038). One hook serves every Discover surface — the results grid,
 * an artist's albums and an album's own page — so a page asks once for all the
 * albums it shows and they all agree on what is rated.
 *
 * The lookup reads only the caller's own ratings and is skipped for albums
 * already known. If it fails, an album reads as unrated; rating it again simply
 * replaces whatever was stored, so the worst case is an overwritten rating the
 * user could not see.
 */
export function useSpotifyAlbumRatings(albumIds: readonly string[]) {
  const key = [...new Set(albumIds)].sort().join(",");
  const [ratings, setRatings] = useState<Record<string, number | null>>({});
  // Albums whose rating is settled, so scrolling back to them asks nothing.
  const known = useRef(new Set<string>());
  // Albums this page rated itself: a lookup that started earlier must not
  // overwrite what the user just chose with an older answer.
  const changed = useRef(new Set<string>());

  useEffect(() => {
    const wanted = key ? key.split(",") : [];
    const missing = wanted.filter((id) => !known.current.has(id));
    if (!missing.length) return;

    const controller = new AbortController();
    void (async () => {
      for (
        let start = 0;
        start < missing.length;
        start += MAX_SAVED_ALBUM_LOOKUP
      ) {
        const batch = missing.slice(start, start + MAX_SAVED_ALBUM_LOOKUP);
        try {
          const response = await fetch(
            `/api/v1/ratings/spotify-albums?ids=${batch.join(",")}`,
            { cache: "no-store", signal: controller.signal },
          );
          if (!response.ok) continue;
          const body = parseResponse(
            SpotifyAlbumRatingsResponseSchema,
            await response.json(),
          );
          if (controller.signal.aborted) return;
          const fresh = batch.filter((id) => !changed.current.has(id));
          for (const id of fresh) known.current.add(id);
          setRatings((current) => {
            const next = { ...current };
            for (const id of fresh) next[id] = null;
            for (const row of body.ratings) {
              if (fresh.includes(row.spotifyAlbumId)) {
                next[row.spotifyAlbumId] = row.rating;
              }
            }
            return next;
          });
        } catch {
          // Aborted by newer results, or the lookup failed: leave unknown.
          if (controller.signal.aborted) return;
        }
      }
    })();
    return () => controller.abort();
  }, [key]);

  const rate = useCallback(
    async (albumId: string, rating: number | null): Promise<number | null> => {
      const stored = await putAlbumRating(albumId, rating);
      changed.current.add(albumId);
      known.current.add(albumId);
      setRatings((current) => ({ ...current, [albumId]: stored }));
      return stored;
    },
    [],
  );

  return { ratings, rate };
}

export type SpotifyAlbumRatings = ReturnType<typeof useSpotifyAlbumRatings>;

/**
 * The stars for one Spotify album, rated without saving it. `compact` sits on a
 * result card; `full` is the album page's own "Your rating".
 */
export function AlbumRatingControl({
  albumId,
  title,
  ratings,
  variant,
}: {
  albumId: string;
  title: string;
  ratings: SpotifyAlbumRatings;
  variant: "full" | "compact";
}) {
  const { rate } = ratings;
  const save = useCallback(
    (next: number | null) => rate(albumId, next),
    [rate, albumId],
  );

  return (
    <StarRating
      label={variant === "compact" ? `Your rating of ${title}` : "Your rating"}
      rating={ratings.ratings[albumId]}
      save={save}
      variant={variant}
    />
  );
}

/**
 * "Your rating" for an album's own page. It asks for this one album's rating
 * and offers the full stars with a clear button.
 */
export function AlbumRating({
  albumId,
  title,
}: {
  albumId: string;
  title: string;
}) {
  const ratings = useSpotifyAlbumRatings([albumId]);
  return (
    <AlbumRatingControl
      albumId={albumId}
      ratings={ratings}
      title={title}
      variant="full"
    />
  );
}

/**
 * "Your rating" for an album the server already knows the rating of: the shared
 * album page reads it with the page, so the stars are right on first paint.
 */
export function SavedAlbumRating({
  albumId,
  rating,
}: {
  albumId: string;
  rating: number | null;
}) {
  const router = useRouter();
  return (
    <StarRating
      onSettled={() => router.refresh()}
      rating={rating}
      save={(next) => putAlbumRating(albumId, next)}
    />
  );
}
