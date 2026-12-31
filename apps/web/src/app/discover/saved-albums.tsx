"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  MAX_SAVED_ALBUM_LOOKUP,
  parseResponse,
  PlaceLibraryReleaseResponseSchema,
  SavedSpotifyAlbumsResponseSchema,
  type DiscoveryAlbumDetail,
  type LibraryList,
  type SavedSpotifyAlbum,
} from "@vinylhound/contracts";

import { Icon } from "../ui";
import { fetchDiscoveryAlbum } from "./discovery-client";

/**
 * Builds the saved record from a Spotify album.
 *
 * Every field Spotify cannot answer is sent as null rather than guessed:
 * catalog number, country, format, packaging and release status have no
 * Spotify equivalent, and inventing them would turn a streaming lookup into a
 * pressing claim. The catalog reference carries `releaseId: null` for the same
 * reason — it names the album concept only (ADR-0019).
 */
export function toPlacement(album: DiscoveryAlbumDetail, list: LibraryList) {
  return {
    artist: album.artist,
    title: album.title,
    releaseYear: album.releaseYear,
    label: album.label,
    catalogNumber: null,
    barcode: album.barcode,
    releaseDate: album.releaseDate,
    country: null,
    format: null,
    packaging: null,
    releaseStatus: null,
    catalogReference: {
      provider: "spotify" as const,
      releaseGroupId: album.id,
      releaseId: null,
      sourceUrl: album.externalUrl,
      // Replaced server-side; the recorded provenance time must not come
      // from an untrusted clock.
      fetchedAt: new Date().toISOString(),
    },
    list,
    notes: null,
    copy: null,
  };
}

type Pending = LibraryList | "remove";

/**
 * Where the signed-in user already has each of these Spotify albums, with the
 * actions that change it. One hook serves every place an album appears — search
 * suggestions, the results grid and an album's own page — so they all agree on
 * what is saved and none offers to add what is already there.
 *
 * The lookup reads only the caller's own records and is skipped for albums
 * already known. If it fails the album simply reads as unsaved: adding is
 * idempotent by identity (ADR-0019), so the worst case is a redundant save.
 */
export function useSavedAlbums(albumIds: readonly string[]) {
  const router = useRouter();
  const key = [...new Set(albumIds)].sort().join(",");
  const [saved, setSaved] = useState<Record<string, SavedSpotifyAlbum[]>>({});
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Albums whose state is settled, so scrolling back to them asks nothing.
  const known = useRef(new Set<string>());
  // Albums this page changed itself: a lookup that started earlier must not
  // overwrite what the user just did with an older answer.
  const changed = useRef(new Set<string>());
  const working = useRef(new Set<string>());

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
            `/api/v1/library/spotify-albums?ids=${batch.join(",")}`,
            { cache: "no-store", signal: controller.signal },
          );
          if (!response.ok) continue;
          const body = parseResponse(
            SavedSpotifyAlbumsResponseSchema,
            await response.json(),
          );
          if (controller.signal.aborted) return;
          const fresh = batch.filter((id) => !changed.current.has(id));
          for (const id of fresh) known.current.add(id);
          setSaved((current) => {
            const next = { ...current };
            for (const id of fresh) next[id] = [];
            for (const row of body.saved) {
              if (fresh.includes(row.spotifyAlbumId)) {
                next[row.spotifyAlbumId] = [
                  ...(next[row.spotifyAlbumId] ?? []),
                  row,
                ];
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

  const run = useCallback(
    async <T,>(
      albumId: string,
      action: Pending,
      fallback: string,
      work: () => Promise<T>,
    ): Promise<T | null> => {
      if (working.current.has(albumId)) return null;
      working.current.add(albumId);
      setPending((current) => ({ ...current, [albumId]: action }));
      setErrors((current) => {
        const next = { ...current };
        delete next[albumId];
        return next;
      });
      try {
        const result = await work();
        changed.current.add(albumId);
        known.current.add(albumId);
        router.refresh();
        return result;
      } catch (caught) {
        setErrors((current) => ({
          ...current,
          [albumId]: caught instanceof Error ? caught.message : fallback,
        }));
        return null;
      } finally {
        working.current.delete(albumId);
        setPending((current) => {
          const next = { ...current };
          delete next[albumId];
          return next;
        });
      }
    },
    [router],
  );

  const add = useCallback(
    (albumId: string, list: LibraryList) =>
      run(albumId, list, "The album could not be saved.", async () => {
        // Search results omit the label and barcode that identify the saved
        // record, so the album's own page is read first.
        const detail = await fetchDiscoveryAlbum(albumId);
        const response = await fetch("/api/v1/library", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(toPlacement(detail, list)),
        });
        const body = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        if (!response.ok) {
          throw new Error(
            body.error?.message ?? "The album could not be saved.",
          );
        }
        const placed = parseResponse(PlaceLibraryReleaseResponseSchema, body);
        const row: SavedSpotifyAlbum = {
          spotifyAlbumId: albumId,
          itemId: placed.libraryItem.id,
          list: placed.libraryItem.list,
          copyCount: placed.libraryItem.copy ? 1 : 0,
        };
        setSaved((current) => ({
          ...current,
          // Saving to the collection promotes a wishlist record in place.
          [albumId]: [
            ...(current[albumId] ?? []).filter(
              (other) => other.itemId !== row.itemId,
            ),
            row,
          ],
        }));
        return row.list;
      }),
    [run],
  );

  const remove = useCallback(
    (albumId: string, itemId: string) =>
      run(albumId, "remove", "The album could not be removed.", async () => {
        const response = await fetch(`/api/v1/library/${itemId}`, {
          method: "DELETE",
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          throw new Error(
            body.error?.message ?? "The album could not be removed.",
          );
        }
        setSaved((current) => ({
          ...current,
          [albumId]: (current[albumId] ?? []).filter(
            (other) => other.itemId !== itemId,
          ),
        }));
        return true;
      }),
    [run],
  );

  return { saved, pending, errors, add, remove };
}

export type SavedAlbums = ReturnType<typeof useSavedAlbums>;

/**
 * Add and remove for one album, in whichever list it is in. An album you do not
 * have offers both lists; one on the wishlist offers to move it to the
 * collection or remove it; one in the collection offers removal only, because
 * moving an owned record back to the wishlist is a decision about its copies
 * (ADR-0011) that belongs on the record's own page. Removal asks first: it
 * takes the record's copies and notes with it.
 *
 * `compact` sits inside a suggestion row and leaves its error to the row;
 * `card` sits under a result card; `full` is the album page's own panel.
 */
export function AlbumSaveControls({
  albumId,
  title,
  saves,
  variant,
}: {
  albumId: string;
  title: string;
  saves: SavedAlbums;
  variant: "compact" | "card" | "full";
}) {
  const [confirming, setConfirming] = useState<LibraryList | null>(null);
  const [notice, setNotice] = useState<LibraryList | null>(null);

  const records = saves.saved[albumId] ?? [];
  const inCollection = records.filter((row) => row.list === "collection");
  const onWishlist = records.filter((row) => row.list === "wishlist");
  const current = inCollection.length
    ? "collection"
    : onWishlist.length
      ? "wishlist"
      : null;
  const currentRecords = current === "collection" ? inCollection : onWishlist;
  const pending = saves.pending[albumId];
  const busy = pending !== undefined;
  const error = saves.errors[albumId];
  const full = variant === "full";

  async function add(list: LibraryList) {
    setNotice(null);
    const placed = await saves.add(albumId, list);
    if (placed) setNotice(placed);
  }

  async function confirmRemove(itemId: string) {
    setNotice(null);
    await saves.remove(albumId, itemId);
    setConfirming(null);
  }

  const listName = (list: LibraryList) =>
    list === "collection" ? "collection" : "wishlist";

  let body: ReactNode;
  if (confirming && currentRecords[0] && currentRecords.length === 1) {
    const [record] = currentRecords;
    const copies = record!.copyCount;
    body = (
      <span
        className="album-save__confirm"
        role="group"
        aria-label={`Remove ${title}`}
      >
        <span>
          Remove from your {listName(confirming)}
          {copies > 0
            ? ` along with its ${copies === 1 ? "copy" : "copies"}`
            : ""}
          ?
        </span>
        <button
          className="album-save__danger"
          disabled={busy}
          onClick={() => void confirmRemove(record!.itemId)}
          type="button"
        >
          {pending === "remove" ? "Removing…" : "Yes, remove"}
        </button>
        <button
          disabled={busy}
          onClick={() => setConfirming(null)}
          type="button"
        >
          Keep it
        </button>
      </span>
    );
  } else {
    body = (
      <>
        {current ? (
          <span className="album-save__status" role="status">
            <Icon name="check" size={14} />
            {current === "collection"
              ? "In your collection"
              : "On your wishlist"}
          </span>
        ) : null}

        {current !== "collection" ? (
          <button
            aria-label={
              full
                ? undefined
                : current === "wishlist"
                  ? `Move ${title} to collection`
                  : `Add ${title} to collection`
            }
            className={full ? "primary-button" : undefined}
            disabled={busy}
            onClick={() => void add("collection")}
            type="button"
          >
            <Icon name="collection" size={full ? 18 : 14} />
            {pending === "collection"
              ? "Saving…"
              : current === "wishlist"
                ? full
                  ? "Move to collection"
                  : "I own it"
                : full
                  ? "Add to collection"
                  : "Collection"}
          </button>
        ) : null}

        {current === null ? (
          <button
            aria-label={full ? undefined : `Add ${title} to wishlist`}
            className={full ? "secondary-button" : undefined}
            disabled={busy}
            onClick={() => void add("wishlist")}
            type="button"
          >
            <Icon name="heart" size={full ? 18 : 14} />
            {pending === "wishlist"
              ? "Saving…"
              : full
                ? "Add to wishlist"
                : "Wishlist"}
          </button>
        ) : null}

        {current && currentRecords.length === 1 ? (
          <button
            aria-label={
              full ? undefined : `Remove ${title} from ${listName(current)}`
            }
            className={full ? "secondary-button" : undefined}
            disabled={busy}
            onClick={() => setConfirming(current)}
            type="button"
          >
            {full ? `Remove from ${listName(current)}` : "Remove"}
          </button>
        ) : null}

        {current && currentRecords.length > 1 && currentRecords[0] ? (
          // Several pressings are saved under this album; removing one is a
          // choice about which, so it is made on the records themselves.
          <Link
            className="album-save__manage"
            href={`/library/${currentRecords[0].itemId}`}
          >
            {currentRecords.length} records · Manage
          </Link>
        ) : null}
      </>
    );
  }

  return (
    <div className={`album-save album-save--${variant}`}>
      {body}
      {full && notice && !busy ? (
        <p className="form-success" role="status">
          <Icon name="check" size={16} /> Saved to your {listName(notice)}.
          Adding it again won&apos;t create a duplicate.
        </p>
      ) : null}
      {error && variant !== "compact" ? (
        <p className="album-save__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
