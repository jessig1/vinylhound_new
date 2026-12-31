import Link from "next/link";

import type {
  DiscoveryAlbum,
  DiscoveryAlbumDetail,
} from "@vinylhound/contracts";

import { DiscoveryArt } from "./discovery-art";
import { formatDuration } from "./discovery-client";
import { withFrom } from "./navigation";

/**
 * The parts of an album's page that come from Spotify, shared by the Discover
 * page (loaded in the browser) and the shared album page (rendered on the
 * server). Presentational only: no state, so either can render it.
 */
export function AlbumHeader({
  album,
  from,
}: {
  album: DiscoveryAlbumDetail;
  /** This page's own address, so the artist page can lead back here. */
  from?: string;
}) {
  return (
    <header className="discover-album-header">
      <DiscoveryArt id={album.id} title={album.title} url={album.coverUrl} />
      <div>
        <p className="section-kicker">
          {album.albumType === "album" ? "Album" : album.albumType}
        </p>
        <h1>{album.title}</h1>
        <p className="discover-album-header__artist">
          {album.artistIds.length === 1 && album.artistIds[0] ? (
            <Link
              href={withFrom(`/discover/artists/${album.artistIds[0]}`, from)}
            >
              {album.artist}
            </Link>
          ) : (
            album.artist
          )}
        </p>
        <p className="field-help">
          {[
            album.releaseDate,
            album.totalTracks ? `${album.totalTracks} tracks` : null,
            album.label,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    </header>
  );
}

export function AlbumTracklist({ album }: { album: DiscoveryAlbumDetail }) {
  if (!album.tracks.length) return null;
  return (
    <section className="discover-group" aria-label="Tracklist">
      <div className="review-section-heading">
        <div>
          <p className="section-kicker">Tracklist</p>
          <h2>{album.tracks.length} tracks</h2>
        </div>
      </div>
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

/**
 * Facts, with the link back to the album on Spotify that Spotify's terms
 * require next to its metadata and cover art.
 */
export function AlbumFacts({ album }: { album: DiscoveryAlbumDetail }) {
  return (
    <section className="discover-detail" aria-label="Album details">
      <dl className="discover-detail__facts">
        <Fact label="Released" value={album.releaseDate} />
        <Fact label="Label" value={album.label} />
        <Fact label="Barcode (UPC)" value={album.barcode} />
        <Fact label="Genres" value={album.genres.join(", ") || null} />
      </dl>
      <p className="field-help">
        Source: Spotify ·{" "}
        <a href={album.externalUrl} rel="noreferrer" target="_blank">
          Open on Spotify
        </a>
      </p>
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ?? "Not listed"}</dd>
    </div>
  );
}

/** Other albums by the same artist, as links into Discover. */
export function RelatedAlbums({
  albums,
  from,
}: {
  albums: DiscoveryAlbum[];
  /** The page listing them, so an album opened from here can lead back. */
  from?: string;
}) {
  if (!albums.length) return null;
  return (
    <section className="settings-card" aria-label="Related albums">
      <h2>Related albums</h2>
      <div className="discovery-grid">
        {albums.map((related) => (
          <Link
            className="discovery-card"
            href={withFrom(`/discover/albums/${related.id}`, from)}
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
