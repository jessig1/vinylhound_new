"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import type { DiscoveryAlbum, DiscoveryArtist } from "@vinylhound/contracts";

import { DiscoveryArt } from "../discover/discovery-art";
import {
  DiscoveryUnavailableError,
  searchDiscovery,
} from "../discover/discovery-client";
import { withFrom } from "../discover/navigation";
import { AlbumSaveControls, useSavedAlbums } from "../discover/saved-albums";
import { Icon } from "../ui";

const DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 2;
const ARTIST_SUGGESTIONS = 4;
const ALBUM_SUGGESTIONS = 6;

type Suggestions = { artists: DiscoveryArtist[]; albums: DiscoveryAlbum[] };

const noSuggestions: Suggestions = { artists: [], albums: [] };

/**
 * Suggests artists and albums as the user types. An artist opens its
 * discography; an album can be added to or removed from either list without
 * leaving the dashboard, or opened for its full detail. Enter and the footer
 * link hand off to `/discover`, which owns the complete results page.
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
  const saves = useSavedAlbums(results.albums.map((album) => album.id));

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
                  href={withFrom(
                    `/discover/artists/${artist.id}`,
                    "/dashboard",
                  )}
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
              {results.albums.map((album) => (
                <div className="dash-suggest__album" key={album.id}>
                  <div className="dash-suggest__row">
                    <Link
                      className="dash-suggest__main"
                      href={withFrom(
                        `/discover/albums/${album.id}`,
                        "/dashboard",
                      )}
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
                    <AlbumSaveControls
                      albumId={album.id}
                      saves={saves}
                      title={album.title}
                      variant="compact"
                    />
                  </div>
                  {saves.errors[album.id] ? (
                    <p className="dash-suggest__error" role="alert">
                      {saves.errors[album.id]}
                    </p>
                  ) : null}
                </div>
              ))}
            </>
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
