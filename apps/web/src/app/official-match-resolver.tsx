"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import {
  MAX_OFFICIAL_MATCH_BATCH,
  parseResponse,
  ResolveOfficialMatchesResponseSchema,
  type LibraryItemResult,
  type ResolveOfficialMatchesResponse,
} from "@vinylhound/contracts";

import { uncheckedOfficialMatchIds } from "./official-match-ids";

async function requestOfficialMatches(
  itemIds: string[],
): Promise<ResolveOfficialMatchesResponse | null> {
  try {
    const response = await fetch("/api/v1/library/official-matches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ itemIds }),
      cache: "no-store",
    });
    if (!response.ok) return null;
    return parseResponse(
      ResolveOfficialMatchesResponseSchema,
      await response.json(),
    );
  } catch {
    // The official cover is a bonus on top of a page that already works.
    return null;
  }
}

/**
 * For a grid that holds its items in state: asks the server to look up the
 * official cover of any item that has not been checked, then hands back the
 * updated items for the grid to swap in. Works through the grid a batch at a
 * time and stops at the first sign of trouble (no provider here, rate limit,
 * network) rather than retrying in a loop; each item is asked about once per
 * page view.
 */
export function useOfficialMatchResolver(
  items: readonly LibraryItemResult[],
  apply: (updated: LibraryItemResult[]) => void,
) {
  const asked = useRef(new Set<string>());
  const halted = useRef(false);
  const mounted = useRef(true);
  const applyLatest = useRef(apply);

  useEffect(() => {
    applyLatest.current = apply;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (halted.current) return;
    const batch = uncheckedOfficialMatchIds(items)
      .filter((id) => !asked.current.has(id))
      .slice(0, MAX_OFFICIAL_MATCH_BATCH);
    if (!batch.length) return;
    // A batch is in flight until its answer lands and `apply` changes
    // `items`, which runs this effect again for the next batch.
    for (const id of batch) asked.current.add(id);
    void requestOfficialMatches(batch).then((result) => {
      if (!mounted.current) return;
      if (!result || !result.discoveryAvailable) {
        halted.current = true;
        return;
      }
      // Fewer answers than questions means the server stopped early.
      if (result.items.length < batch.length) halted.current = true;
      if (result.items.length) applyLatest.current(result.items);
    });
  }, [items]);
}

/**
 * For a page the server renders: looks up the listed records once and
 * refreshes the page when the answer changes what it shows. Renders nothing.
 *
 * Most pages only change when a cover was found, so that is the default. A
 * page that also says "no official cover found" (the record's own page) asks
 * to refresh whenever a lookup completed.
 */
export function OfficialMatchResolver({
  itemIds,
  refreshOnNoMatch = false,
}: {
  itemIds: string[];
  refreshOnNoMatch?: boolean;
}) {
  const router = useRouter();
  const key = itemIds.slice(0, MAX_OFFICIAL_MATCH_BATCH).join(",");

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    void requestOfficialMatches(key.split(",")).then((result) => {
      if (cancelled || !result) return;
      const changed = refreshOnNoMatch
        ? result.items.length > 0
        : result.items.some((item) => item.officialMatch);
      if (changed) router.refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [key, refreshOnNoMatch, router]);

  return null;
}
