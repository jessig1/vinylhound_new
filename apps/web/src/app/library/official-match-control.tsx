"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  parseResponse,
  UpdateLibraryItemResponseSchema,
  type OfficialMatch,
} from "@vinylhound/contracts";

type Action = "clear" | "lookup";

/**
 * Where a record's official cover came from, and the way out when it is wrong.
 * A match is automatic and the title the scan read may be off, so the user can
 * always drop it (the record then keeps their own photo, and is not matched
 * again) or ask for another look.
 */
export function OfficialMatchControl({
  itemId,
  officialMatch,
  checked,
  hasPhoto,
}: {
  itemId: string;
  officialMatch: OfficialMatch | null;
  /** Whether a lookup has run (or the user cleared the match). */
  checked: boolean;
  /** Whether the user has a photo of this record to fall back on. */
  hasPhoto: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: Action) {
    if (pending) return;
    setPending(action);
    setError(null);
    try {
      const response = await fetch(`/api/v1/library/${itemId}/official-match`, {
        method: action === "clear" ? "DELETE" : "POST",
        cache: "no-store",
      });
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = (body as { error?: { message?: string } }).error
          ?.message;
        throw new Error(message ?? "That could not be saved. Try again.");
      }
      parseResponse(UpdateLibraryItemResponseSchema, body);
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "That could not be saved. Try again.",
      );
    } finally {
      setPending(null);
    }
  }

  if (!officialMatch && !checked) return null;

  return (
    <div className="official-match">
      {officialMatch ? (
        <>
          <p className="field-help">
            Official cover from{" "}
            <a href={officialMatch.sourceUrl} rel="noreferrer" target="_blank">
              Spotify
            </a>
            .
          </p>
          <button
            className="text-button"
            disabled={pending !== null}
            onClick={() => void run("clear")}
            type="button"
          >
            {pending === "clear"
              ? "Saving…"
              : hasPhoto
                ? "Not this album? Use my photo"
                : "Not this album? Remove the cover"}
          </button>
        </>
      ) : (
        <>
          <p className="field-help">
            No official cover found{hasPhoto ? "; your photo is shown." : "."}
          </p>
          <button
            className="text-button"
            disabled={pending !== null}
            onClick={() => void run("lookup")}
            type="button"
          >
            {pending === "lookup" ? "Looking…" : "Look for the official cover"}
          </button>
        </>
      )}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
