import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import type {
  DiscoveryAlbum,
  DiscoveryAlbumDetail,
} from "@vinylhound/contracts";
import {
  DatabaseCommandError,
  getAlbumPage,
  getScanDatesForUser,
  listLibraryItemsForAlbums,
  listScanImagesForUser,
  listSpotifyAlbumRatingsForUser,
  type AlbumPage,
  type AlbumPressing,
} from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext, type ServerContext } from "@/server/context";

import { AlbumGallery, type GallerySlide } from "../../library/album-gallery";
import { SavedAlbumRating } from "../../discover/album-ratings";
import {
  AlbumFacts,
  AlbumTracklist,
  RelatedAlbums,
} from "../../discover/album-detail-view";
import { withFrom } from "../../discover/navigation";
import { toneForId } from "../../library-album-card";
import { RatingControl } from "../../rating-control";
import { Icon } from "../../ui";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A slow Spotify must not hold the page: the rest of it needs no provider. */
const OFFICIAL_ALBUM_TIMEOUT_MS = 4_000;

/**
 * The shared page for one album (ADR-0037). Everyone who has saved it, however
 * their scan spelled it, lands on the same page: the official album from
 * Spotify when the album is linked, otherwise the names collectors confirmed
 * and the pressings recorded under it. Only the "Your copy" panel is personal:
 * it reads the signed-in user's own rows, so quantity, scan date, photos and
 * notes never reach anyone else.
 */
export default async function AlbumPageRoute({
  params,
}: {
  params: Promise<{ albumId: string }>;
}) {
  const { albumId } = await params;
  if (!UUID_PATTERN.test(albumId)) notFound();

  const context = getServerContext();
  const userId = await requireUserId(context);

  const page = await getAlbumPage(context.database.core, { albumId }).catch(
    (error: unknown) => {
      if (error instanceof DatabaseCommandError && error.code === "not_found") {
        notFound();
      }
      throw error;
    },
  );
  // Name variants of one Spotify album share one address, the oldest row's.
  if (page.canonicalAlbumId !== page.id) {
    redirect(`/albums/${page.canonicalAlbumId}`);
  }

  const [official, yourItems, albumRatings] = await Promise.all([
    loadOfficialAlbum(context, userId, page),
    listLibraryItemsForAlbums(context.database.core, context.database.scan, {
      userId,
      albumIds: page.albumIds,
    }),
    // A linked album is rated as an album (ADR-0038), saved or not.
    page.spotifyAlbumId
      ? listSpotifyAlbumRatingsForUser(context.database.core, {
          userId,
          spotifyAlbumIds: [page.spotifyAlbumId],
        })
      : [],
  ]);
  const albumRating = albumRatings[0]?.rating ?? null;

  const related = official
    ? await loadRelatedAlbums(context, userId, official)
    : [];

  const scanIds = yourItems.flatMap((item) =>
    item.confirmedFromScanId ? [item.confirmedFromScanId] : [],
  );
  const [scanDates, photos] = await Promise.all([
    getScanDatesForUser(context.database.scan, { userId, scanIds }),
    Promise.all(
      yourItems.map(async (item) =>
        item.confirmedFromScanId
          ? await listScanImagesForUser(context.database.scan, {
              userId,
              scanId: item.confirmedFromScanId,
            }).catch((error: unknown) => {
              // A scan that is gone costs the photos, not the page.
              if (
                error instanceof DatabaseCommandError &&
                error.code === "not_found"
              ) {
                return [];
              }
              throw error;
            })
          : [],
      ),
    ),
  ]);

  const custom = page.spotifyAlbumId === null;

  // The official cover leads; the viewer's own photos follow.
  const slides: GallerySlide[] = [];
  if (official?.coverUrl) {
    slides.push({
      key: "official",
      label: "Official cover · Spotify",
      officialUrl: official.coverUrl,
    });
  }
  yourItems.forEach((item, index) => {
    const scanId = item.confirmedFromScanId;
    if (!scanId) return;
    (photos[index] ?? []).forEach((image, position, all) => {
      slides.push({
        key: image.id,
        label: `Your photo ${position + 1} of ${all.length}`,
        image: { scanId, imageId: image.id },
      });
    });
  });
  const tone = toneForId(page.id);
  // This page's address, so an album or artist opened from it can lead back.
  const here = `/albums/${page.id}`;

  return (
    <main className="content-page album-page">
      <Link className="back-link" href="/collection">
        <Icon name="arrowLeft" size={17} />
        Back to collection
      </Link>

      <div className="album-view">
        <div className="album-view__top">
          <div className="album-view__gallery">
            <AlbumGallery
              slides={
                slides.length
                  ? slides
                  : [{ key: "none", label: "No picture yet" }]
              }
              title={page.title}
              tone={tone}
            />
          </div>

          <header className="album-view__summary">
            <p className="section-kicker">
              {custom
                ? "Custom entry"
                : official?.albumType === "album"
                  ? "Album"
                  : (official?.albumType ?? "Album")}
            </p>
            <h1>{official?.title ?? page.title}</h1>
            <p className="album-view__artist">
              {official &&
              official.artistIds.length === 1 &&
              official.artistIds[0] ? (
                <Link
                  href={withFrom(
                    `/discover/artists/${official.artistIds[0]}`,
                    here,
                  )}
                >
                  {official.artist}
                </Link>
              ) : (
                (official?.artist ?? page.artist)
              )}
            </p>
            {official ? (
              <p className="album-view__meta">
                {[
                  official.releaseDate,
                  official.label,
                  official.totalTracks
                    ? `${official.totalTracks} tracks`
                    : null,
                  official.genres.slice(0, 3).join(", ") || null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
            <section className="album-view__yours-card" aria-label="Your copy">
              {yourItems.length ? (
                yourItems.map((item) => {
                  const wishlist = item.list === "wishlist";
                  const scanId = item.confirmedFromScanId;
                  const scannedAt = scanId ? scanDates.get(scanId) : undefined;
                  return (
                    <div className="album-view__yours" key={item.id}>
                      <span
                        className={`status ${wishlist ? "status--review" : "status--success"}`}
                      >
                        <Icon
                          name={wishlist ? "heart" : "collection"}
                          size={14}
                        />
                        {wishlist
                          ? "On your wishlist"
                          : `In your collection · ${item.copyCount} ${item.copyCount === 1 ? "copy" : "copies"}`}
                      </span>
                      <small className="field-help">
                        Saved {new Date(item.createdAt).toLocaleDateString()}
                        {scanId && scannedAt ? (
                          <>
                            {" · "}
                            <Link href={`/scans/${scanId}`}>
                              Scanned {new Date(scannedAt).toLocaleDateString()}
                            </Link>
                          </>
                        ) : null}
                      </small>
                      {
                        // A record on a linked album is rated with the album,
                        // below; one whose official album is hidden is its own.
                        item.officialAlbumId ? null : (
                          <RatingControl
                            itemId={item.id}
                            rating={item.rating}
                          />
                        )
                      }
                      <Link
                        className="text-button"
                        href={`/library/${item.id}`}
                      >
                        Open your record
                      </Link>
                    </div>
                  );
                })
              ) : (
                <p className="field-help">
                  This album isn&rsquo;t in your collection or wishlist.
                </p>
              )}
              {page.spotifyAlbumId ? (
                <div className="album-view__yours">
                  <SavedAlbumRating
                    albumId={page.spotifyAlbumId}
                    rating={albumRating}
                  />
                </div>
              ) : null}
            </section>
            {official ? (
              <a
                className="text-button"
                href={official.externalUrl}
                rel="noreferrer noopener"
                target="_blank"
              >
                Open on Spotify
              </a>
            ) : null}
            {custom ? (
              <p className="field-help">
                This album is not matched to an official release. The names and
                pressings below were recorded by collectors; your own notes,
                photos and copies stay private to you.
              </p>
            ) : official ? null : (
              <p className="field-help" role="status">
                Spotify&rsquo;s details for this album aren&rsquo;t available
                right now. Your own records are unaffected.
              </p>
            )}
          </header>

          <div className="album-view__main">
            {official ? (
              <>
                <AlbumTracklist album={official} />
                <AlbumFacts album={official} />
              </>
            ) : null}
            <Pressings pressings={page.pressings} />
          </div>
        </div>
        <div className="album-view__related">
          <RelatedAlbums albums={related} from={here} />
        </div>
      </div>
    </main>
  );
}

/**
 * The album as Spotify describes it, read from the cache every user shares.
 * Null for a custom entry, with no provider configured, or when Spotify does
 * not answer in time: the page is complete without it.
 */
async function loadOfficialAlbum(
  context: ServerContext,
  userId: string,
  page: AlbumPage,
): Promise<DiscoveryAlbumDetail | null> {
  if (!page.spotifyAlbumId || !context.discovery) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      context.discovery.getAlbum({ albumId: page.spotifyAlbumId, userId }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), OFFICIAL_ALBUM_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The artist's other albums; a failure or slow answer just hides the section. */
async function loadRelatedAlbums(
  context: ServerContext,
  userId: string,
  album: DiscoveryAlbumDetail,
): Promise<DiscoveryAlbum[]> {
  const artistId = album.artistIds[0];
  if (!artistId || !context.discovery) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      context.discovery.getArtist({ artistId, userId }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), OFFICIAL_ALBUM_TIMEOUT_MS);
      }),
    ]);
    return (result?.albums ?? []).filter((other) => other.id !== album.id);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function Pressings({ pressings }: { pressings: AlbumPressing[] }) {
  const recorded = pressings
    .map((pressing) => ({ pressing, facts: pressingFacts(pressing) }))
    .filter(({ facts }) => facts.length > 0);
  if (!recorded.length) return null;
  return (
    <section className="settings-card" aria-label="Pressings">
      <h2>Pressings collectors have recorded</h2>
      {recorded.map(({ pressing, facts }) => (
        <dl className="detail-list" key={pressing.id}>
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ))}
      <p className="pressing-note">
        <Icon name="info" size={16} /> A cover identifies an album, not a
        pressing. Only edition details taken from the record itself prove which
        pressing someone owns.
      </p>
    </section>
  );
}

function pressingFacts(pressing: AlbumPressing) {
  const facts: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string | number | null) => {
    if (value !== null && value !== "")
      facts.push({ label, value: String(value) });
  };
  add("Released", pressing.releaseDate ?? pressing.releaseYear);
  add("Label", pressing.label);
  add("Catalog number", pressing.catalogNumber);
  add("Format", pressing.format);
  add("Country", pressing.country);
  add("Packaging", pressing.packaging);
  add("Status", pressing.releaseStatus);
  add("Barcode", pressing.barcode);
  return facts;
}
