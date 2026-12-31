"use client";

import { useRouter } from "next/navigation";

import {
  parseResponse,
  UpdateLibraryItemResponseSchema,
} from "@vinylhound/contracts";

import { readApiError, StarRating } from "./star-rating";

/**
 * Rates a saved record from 1 to 5 stars through `PATCH /library/{itemId}`, and
 * clears the rating again (ADR-0038). A record linked to a Spotify album stores
 * the rating on the album, so the same stars appear on Discover and on every
 * pressing of it; `onRated` lets a list that shows several records of one album
 * keep them in step without a reload.
 */
export function RatingControl({
  itemId,
  rating,
  label = "Your rating",
  variant = "full",
  onRated,
}: {
  itemId: string;
  rating: number | null | undefined;
  label?: string;
  variant?: "full" | "compact";
  onRated?: (rating: number | null) => void;
}) {
  const router = useRouter();

  async function save(next: number | null) {
    const response = await fetch(`/api/v1/library/${itemId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rating: next }),
    });
    if (!response.ok) {
      throw await readApiError(response, "The rating could not be saved.");
    }
    const saved = parseResponse(
      UpdateLibraryItemResponseSchema,
      await response.json(),
    );
    // A server that predates ratings answers without the field: trust the
    // request that just succeeded rather than reading it as "cleared".
    return saved.rating === undefined ? next : saved.rating;
  }

  return (
    <StarRating
      label={label}
      onSettled={(stored) => {
        onRated?.(stored);
        router.refresh();
      }}
      rating={rating}
      save={save}
      variant={variant}
    />
  );
}
