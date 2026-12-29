"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { LibraryList } from "@vinylhound/contracts";

import { Icon } from "../ui";

/**
 * "In collection" / "On wishlist" as one two-way control at the top of the
 * album, so where the record stands is visible and changeable without
 * scrolling. Moving to the wishlist stays behind removing every copy first
 * (ADR-0011, ADR-0024), so that side is disabled, with the reason beside it,
 * while copies exist.
 */
export function LibraryListSwitch({
  itemId,
  list,
  copyCount,
}: {
  itemId: string;
  list: LibraryList;
  copyCount: number;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = pending || refreshing;
  const blocked = list === "collection" && copyCount > 0;

  async function moveTo(next: LibraryList) {
    if (busy || next === list) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/library/${itemId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ list: next }),
      });
      const body = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "The record could not be moved.",
        );
      }
      startRefresh(() => router.refresh());
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Something went wrong.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="list-switch">
      <div
        aria-label="Where this record lives"
        className="list-switch__group"
        role="group"
      >
        <button
          aria-pressed={list === "collection"}
          className="list-switch__option"
          disabled={busy}
          onClick={() => void moveTo("collection")}
          type="button"
        >
          <Icon name="collection" size={16} />
          In my collection
        </button>
        <button
          aria-pressed={list === "wishlist"}
          className="list-switch__option"
          disabled={busy || blocked}
          onClick={() => void moveTo("wishlist")}
          type="button"
        >
          <Icon name="heart" size={16} />
          On my wishlist
        </button>
      </div>
      {blocked ? (
        <p className="field-help">
          To move this to your wishlist, remove its{" "}
          {copyCount === 1 ? "copy" : "copies"} in Manage first.
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <span aria-live="polite" className="visually-hidden">
        {busy ? "Moving…" : ""}
      </span>
    </div>
  );
}
