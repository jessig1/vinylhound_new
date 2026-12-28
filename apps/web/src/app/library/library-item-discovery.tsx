"use client";

import Link from "next/link";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";

import type {
  CatalogReference,
  DiscoveryAlbum,
  DiscoveryAlbumDetail,
  OfficialMatch,
} from "@vinylhound/contracts";

import { DiscoveryArt } from "../discover/discovery-art";
import {
  fetchDiscoveryAlbum,
  fetchDiscoveryArtist,
  formatDuration,
} from "../discover/discovery-client";

interface SpotifyAlbumState {
  album: DiscoveryAlbumDetail | null;
  relatedAlbums: DiscoveryAlbum[];
}

const SpotifyAlbumContext = createContext<SpotifyAlbumState>({
  album: null,
  relatedAlbums: [],
});

/**
 * Fetches, once, the Spotify data shared by the tracklist and related-albums
 * pieces below -- they render in different spots in the library item page's
 * layout (release details, page bottom), so a single provider avoids each one
 * repeating the same two network calls. The album comes from the record's
 * official match when it has one, otherwise from a Spotify catalog reference
 * it was saved with; a MusicBrainz reference has no Spotify equivalent
 * (ADR-0019). Discovery itself is an optional per-deployment feature, so a
 * failed or skipped lookup just leaves state empty: the rest of the page
 * already renders fine without it.
 *
 * The cover is deliberately not read from here: it comes from the official
 * match, so hiding the match removes it everywhere at once.
 */
export function LibraryItemDiscoveryProvider({
  catalogReference,
  officialMatch,
  officialAlbumId = null,
  children,
}: {
  catalogReference: CatalogReference | null;
  officialMatch: OfficialMatch | null;
  /** The shared album's verified Spotify ID, known even while the cover is not. */
  officialAlbumId?: string | null;
  children: ReactNode;
}) {
  const spotifyAlbumId =
    officialAlbumId ??
    officialMatch?.albumId ??
    (catalogReference?.provider === "spotify"
      ? catalogReference.releaseGroupId
      : null);
  const [album, setAlbum] = useState<DiscoveryAlbumDetail | null>(null);
  const [relatedAlbums, setRelatedAlbums] = useState<DiscoveryAlbum[]>([]);

  useEffect(() => {
    setAlbum(null);
    setRelatedAlbums([]);
    if (!spotifyAlbumId) return;
    const controller = new AbortController();
    fetchDiscoveryAlbum(spotifyAlbumId, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setAlbum(result);
        const artistId = result.artistIds[0];
        if (!artistId) return;
        fetchDiscoveryArtist(artistId, { signal: controller.signal })
          .then((artistResult) => {
            if (controller.signal.aborted) return;
            setRelatedAlbums(
              artistResult.albums.filter(
                (candidate) => candidate.id !== result.id,
              ),
            );
          })
          .catch(() => {
            // Related albums are a bonus; leave the section hidden on failure.
          });
      })
      .catch(() => {
        // Best-effort: discovery may be unconfigured or the lookup may fail.
        // The page already renders fine with the scan-photo cover.
      });
    return () => controller.abort();
  }, [spotifyAlbumId]);

  return (
    <SpotifyAlbumContext.Provider value={{ album, relatedAlbums }}>
      {children}
    </SpotifyAlbumContext.Provider>
  );
}

/** Tracklist section; renders nothing until a Spotify album with tracks loads. */
export function LibraryItemTracklist() {
  const { album } = useContext(SpotifyAlbumContext);
  if (!album?.tracks.length) return null;
  return (
    <section className="settings-card">
      <h2>Tracklist</h2>
      <div className="discover-tracklist">
        <ol>
          {album.tracks.map((track) => (
            <li key={track.id}>
              <span className="discover-tracklist__position">
                {track.trackNumber ?? "—"}
              </span>
              <span className="discover-tracklist__title">{track.title}</span>
              <span className="discover-tracklist__length">
                {track.durationMs ? formatDuration(track.durationMs) : ""}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Related-albums section; renders nothing until the artist lookup resolves. */
export function LibraryItemRelatedAlbums() {
  const { relatedAlbums } = useContext(SpotifyAlbumContext);
  if (!relatedAlbums.length) return null;
  return (
    <section className="settings-card">
      <h2>Related albums</h2>
      <div className="discovery-grid">
        {relatedAlbums.map((related) => (
          <Link
            className="discovery-card"
            href={`/discover/albums/${related.id}`}
            key={related.id}
          >
            <DiscoveryArt
              id={related.id}
              title={related.title}
              url={related.coverUrl}
            />
            <span className="discovery-card__body">
              <strong>{related.title}</strong>
              <small className="discovery-card__meta">
                {related.releaseYear ?? ""}
              </small>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
