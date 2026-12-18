"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import {
  parseResponse,
  PlaceLibraryReleaseResponseSchema,
  type DiscoveryAlbum,
  type DiscoveryArtist,
  type LibraryList,
} from "@vinylhound/contracts";

import { DiscoveryArt } from "../discover/discovery-art";
import {
  DiscoveryUnavailableError,
  fetchDiscoveryAlbum,
  searchDiscovery,
} from "../discover/discovery-client";
import { toPlacement } from "../discover/save-to-library";
import { Icon } from "../ui";

const DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 2;
const ARTIST_SUGGESTIONS = 4;
const ALBUM_SUGGESTIONS = 6;

type Suggestions = { artists: DiscoveryArtist[]; albums: DiscoveryAlbum[] };

const noSuggestions: Suggestions = { artists: [], albums: [] };

/**
 * Suggests artists and albums as the user types. An artist opens its
 * discography; an album can be saved to either list without leaving the
 * dashboard, or opened for its full detail. Enter and the footer link hand
 * off to `/discover`, which owns the complete results page.
 */
export function DashboardSearch() {
  const router = useRouter();
  const panelId = useId();
  const container = useRef<HTMLDivElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [results, setResults] = useState<Suggestions>(noSuggestions);
  const [searchedFor, setSearchedFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<Record<string, LibraryList>>({});
  const [saved, setSaved] = useState<Record<string, LibraryList>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < MIN_QUERY_LENGTH) {
      inFlight.current?.abort();
      inFlight.current = null;
      setResults(noSuggestions);
      setSearchedFor(null);
      setPending(false);
      setNotice(null);
      return;
    }
    const timer = setTimeout(() => {
      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;
      setPending(true);
      searchDiscovery(trimmed, {
        type: "all",
        limit: 8,
        signal: controller.signal,
      })
        .then((response) => {
          if (controller.signal.aborted) return;
          setResults({
            artists: response.artists.slice(0, ARTIST_SUGGESTIONS),
            albums: response.albums.slice(0, ALBUM_SUGGESTIONS),
          });
          setSearchedFor(response.query);
          setNotice(null);
        })
        .catch((caught: unknown) => {
          if (controller.signal.aborted) return;
          setResults(noSuggestions);
          setSearchedFor(trimmed);
          setNotice(
            caught instanceof DiscoveryUnavailableError
              ? caught.message
              : caught instanceof Error
                ? caught.message
                : "The search could not be completed.",
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setPending(false);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);

  useEffect(() => () => inFlight.current?.abort(), []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function seeAllResults() {
    if (!trimmed) return;
    setOpen(false);
    router.push(`/discover?q=${encodeURIComponent(trimmed)}`);
  }

  async function save(album: DiscoveryAlbum, list: LibraryList) {
    if (saving[album.id]) return;
    setSaving((current) => ({ ...current, [album.id]: list }));
    setSaveError(null);
    try {
      // Search results omit label and barcode; the album page carries them.
      const detail = await fetchDiscoveryAlbum(album.id);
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
          body.error?.message ?? "The record could not be saved.",
        );
      }
      const placed = parseResponse(PlaceLibraryReleaseResponseSchema, body);
      setSaved((current) => ({
        ...current,
        [album.id]: placed.libraryItem.list,
      }));
      router.refresh();
    } catch (caught) {
      setSaveError(
        caught instanceof Error
          ? caught.message
          : "The record could not be saved.",
      );
    } finally {
      setSaving((current) => {
        const next = { ...current };
        delete next[album.id];
        return next;
      });
    }
  }

  const showPanel = open && trimmed.length >= MIN_QUERY_LENGTH;
  const hasResults = results.artists.length > 0 || results.albums.length > 0;
  const showEmpty =
    searchedFor !== null && !hasResults && !pending && notice === null;

  return (
    <div className="dash-search" ref={container}>
      <div className="dash-search__field">
        <Icon name="search" size={18} />
        <input
          aria-controls={panelId}
          aria-expanded={showPanel}
          aria-label="Search artists or albums"
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            if (event.key === "Enter") {
              event.preventDefault();
              seeAllResults();
            }
          }}
          placeholder="Search artists or albums…"
          type="search"
          value={query}
        />
        {query ? (
          <button
            aria-label="Clear search"
            className="dash-search__clear"
            onClick={() => {
              setQuery("");
              setOpen(false);
            }}
            type="button"
          >
            ✕
          </button>
        ) : null}
      </div>

      {showPanel ? (
        <div aria-label="Suggestions" className="dash-suggest" id={panelId}>
          {pending && !hasResults ? (
            <p className="dash-suggest__status" role="status">
              Searching…
            </p>
          ) : null}
          {notice ? (
            <p className="dash-suggest__status" role="status">
              {notice}
            </p>
          ) : null}
          {showEmpty ? (
            <p className="dash-suggest__status" role="status">
              Nothing found for “{searchedFor}”. Try a different spelling, or
              the artist on its own.
            </p>
          ) : null}

          {results.artists.length ? (
            <>
              <p className="dash-suggest__group">Artists</p>
              {results.artists.map((artist) => (
                <Link
                  className="dash-suggest__row"
                  href={`/discover/artists/${artist.id}`}
                  key={artist.id}
                  onClick={() => setOpen(false)}
                >
                  <span className="dash-suggest__art">
                    <DiscoveryArt
                      id={artist.id}
                      shape="circle"
                      title={artist.name}
                      url={artist.imageUrl}
                    />
                  </span>
                  <span className="dash-suggest__body">
                    <strong>{artist.name}</strong>
                    <small>
                      {artist.genres.slice(0, 2).join(", ") || "Artist"}
                    </small>
                  </span>
                  <span className="dash-suggest__hint">
                    Discography <Icon name="arrowRight" size={14} />
                  </span>
                </Link>
              ))}
            </>
          ) : null}

          {results.albums.length ? (
            <>
              <p className="dash-suggest__group">Albums</p>
              {results.albums.map((album) => {
                const savedTo = saved[album.id];
                const savingTo = saving[album.id];
                return (
                  <div className="dash-suggest__row" key={album.id}>
                    <Link
                      className="dash-suggest__main"
                      href={`/discover/albums/${album.id}`}
                      onClick={() => setOpen(false)}
                    >
                      <span className="dash-suggest__art">
                        <DiscoveryArt
                          id={album.id}
                          title={album.title}
                          url={album.coverUrl}
                        />
                      </span>
                      <span className="dash-suggest__body">
                        <strong>{album.title}</strong>
                        <small>
                          {[album.artist, album.releaseYear]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                    </Link>
                    {savedTo ? (
                      <span className="dash-suggest__saved" role="status">
                        <Icon name="check" size={14} />
                        {savedTo === "collection"
                          ? "In collection"
                          : "On wishlist"}
                      </span>
                    ) : (
                      <span className="dash-suggest__actions">
                        <button
                          aria-label={`Add ${album.title} to collection`}
                          disabled={savingTo !== undefined}
                          onClick={() => void save(album, "collection")}
                          type="button"
                        >
                          <Icon name="collection" size={14} />
                          {savingTo === "collection" ? "Saving…" : "Collection"}
                        </button>
                        <button
                          aria-label={`Add ${album.title} to wishlist`}
                          disabled={savingTo !== undefined}
                          onClick={() => void save(album, "wishlist")}
                          type="button"
                        >
                          <Icon name="heart" size={14} />
                          {savingTo === "wishlist" ? "Saving…" : "Wishlist"}
                        </button>
                      </span>
                    )}
                  </div>
                );
              })}
            </>
          ) : null}

          {saveError ? (
            <p className="dash-suggest__error" role="alert">
              {saveError}
            </p>
          ) : null}

          {hasResults ? (
            <Link
              className="dash-suggest__all"
              href={`/discover?q=${encodeURIComponent(trimmed)}`}
              onClick={() => setOpen(false)}
            >
              See all results for “{trimmed}”
              <Icon name="arrowRight" size={15} />
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
