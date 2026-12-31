"use client";

import { useEffect, useId, useRef, useState } from "react";

import { LIBRARY_RATING_MAX } from "@vinylhound/contracts";

import { Icon } from "./ui";

const VALUES = Array.from({ length: LIBRARY_RATING_MAX }, (_, i) => i + 1);

/**
 * One interactive 1 to 5 star rating, whatever it rates (ADR-0038). It owns
 * everything about how the stars behave and nothing about where the rating is
 * stored: `save` writes a rating (`null` clears it) and answers with the value
 * the server stored, so a saved record and a Spotify album on Discover share
 * one control and one set of behaviours.
 *
 * It is a radio group, so the arrow keys move through the stars and a screen
 * reader announces the chosen one. The `full` variant clears with a button of
 * its own, because a radio cannot be unchecked; the `compact` variant, which
 * sits on a card with no room for one, clears when the chosen star is chosen
 * again.
 *
 * The stars settle at once and the request follows. While one is in flight, a
 * newer choice waits and only the latest is sent, so holding an arrow key does
 * not queue a request per star, and a late answer can never overwrite a newer
 * choice. If the server refuses, the stars return to the last stored rating.
 * `onSettled` runs once everything asked for has been stored.
 *
 * A new `rating` prop (the lookup that fills a card in finished, or the same
 * album was rated somewhere else on the page) is followed, unless the user is
 * in the middle of changing it.
 */
export function StarRating({
  rating,
  save,
  label = "Your rating",
  variant = "full",
  onSettled,
}: {
  rating: number | null | undefined;
  save: (next: number | null) => Promise<number | null>;
  /** The group's accessible name; on a card it should name the album. */
  label?: string;
  variant?: "full" | "compact";
  onSettled?: (stored: number | null) => void;
}) {
  const name = useId();
  const compact = variant === "compact";
  const [value, setValue] = useState<number | null>(rating ?? null);
  // The star under the pointer, previewed until it leaves.
  const [preview, setPreview] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the server last stored, and what the user most recently asked for.
  const stored = useRef<number | null>(rating ?? null);
  const wanted = useRef<number | null>(rating ?? null);
  const sending = useRef(false);

  useEffect(() => {
    if (sending.current || wanted.current !== stored.current) return;
    const next = rating ?? null;
    stored.current = next;
    wanted.current = next;
    setValue(next);
  }, [rating]);

  async function flush() {
    if (sending.current) return;
    sending.current = true;
    let succeeded = false;
    try {
      while (wanted.current !== stored.current) {
        const target = wanted.current;
        const confirmed = await save(target);
        stored.current = confirmed;
        // Only follow the server if the user has not chosen again meanwhile.
        if (wanted.current === target) {
          wanted.current = confirmed;
          setValue(confirmed);
        }
      }
      succeeded = true;
    } catch (caught) {
      wanted.current = stored.current;
      setValue(stored.current);
      setError(
        caught instanceof Error ? caught.message : "Something went wrong.",
      );
    } finally {
      sending.current = false;
    }
    if (succeeded) onSettled?.(stored.current);
  }

  function choose(next: number | null) {
    setError(null);
    wanted.current = next;
    setValue(next);
    void flush();
  }

  const shown = preview ?? value ?? 0;

  return (
    <fieldset className={`rating-control rating-control--${variant}`}>
      <legend
        className={compact ? "visually-hidden" : "rating-control__legend"}
      >
        {label}
        {compact ? ". Choose the selected star again to clear it." : null}
      </legend>
      <div
        className="rating-control__row"
        onMouseLeave={() => setPreview(null)}
      >
        <div className="rating-control__stars">
          {VALUES.map((star) => (
            <label
              className={
                star <= shown
                  ? "rating-control__star is-on"
                  : "rating-control__star"
              }
              key={star}
              onMouseEnter={() => setPreview(star)}
            >
              <input
                checked={value === star}
                className="visually-hidden"
                name={name}
                onChange={() => choose(star)}
                // A checked radio fires no change, so this is how the compact
                // variant, which has no clear button, takes a rating back.
                onClick={() => {
                  if (compact && value === star) choose(null);
                }}
                type="radio"
                value={star}
              />
              <Icon name="star" size={compact ? 18 : 26} />
              <span className="visually-hidden">
                {star} {star === 1 ? "star" : "stars"}
              </span>
            </label>
          ))}
        </div>
        {compact ? null : value !== null ? (
          <button
            className="text-button rating-control__clear"
            onClick={() => choose(null)}
            type="button"
          >
            Clear rating
          </button>
        ) : (
          <span className="field-help rating-control__hint">Not rated yet</span>
        )}
      </div>
      {error ? (
        <p className="form-error rating-control__error" role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * Reads a failed API response into the message the user should see, falling
 * back to `fallback` when the body carries none.
 */
export async function readApiError(
  response: Response,
  fallback: string,
): Promise<Error> {
  const body: unknown = await response.json().catch(() => ({}));
  const message = (body as { error?: { message?: string } }).error?.message;
  return new Error(message ?? fallback);
}
