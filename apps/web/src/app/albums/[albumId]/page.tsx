import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import type { DiscoveryAlbumDetail } from "@vinylhound/contracts";
import {
  DatabaseCommandError,
  getAlbumPage,
  getScanDatesForUser,
  listLibraryItemsForAlbums,
  listScanImagesForUser,
  type AlbumPage,
  type AlbumPressing,
} from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext, type ServerContext } from "@/server/context";

import { CoverArt } from "../../cover-art";
import {
  AlbumFacts,
  AlbumHeader,
  AlbumTracklist,
} from "../../discover/album-detail-view";
import { toneForId } from "../../library-album-card";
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

  const [official, yourItems] = await Promise.all([
    loadOfficialAlbum(context, userId, page),
    listLibraryItemsForAlbums(context.database.core, context.database.scan, {
      userId,
      albumIds: page.albumIds,
    }),
  ]);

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

  return (
    <main className="content-page album-page">
      <Link className="back-link" href="/collection">
        <Icon name="arrowLeft" size={17} />
        Back to collection
      </Link>

      {official ? (
        <AlbumHeader album={official} />
      ) : (
        <header className="page-heading">
          <p className="section-kicker">{custom ? "Custom entry" : "Album"}</p>
          <h1>{page.title}</h1>
          <p className="result-artist">{page.artist}</p>
        </header>
      )}

      {custom ? (
        <p className="field-help">
          This album is not matched to an official release. The names and
          pressings below were recorded by collectors; your own notes, photos
          and copies stay private to you.
        </p>
      ) : official ? null : (
        <p className="field-help" role="status">
          Spotify&rsquo;s details for this album aren&rsquo;t available right
          now. Your own records below are unaffected.
        </p>
      )}

      <section className="settings-card" aria-label="Your copy">
        <h2>Your copy</h2>
        {yourItems.length ? (
          yourItems.map((item, index) => {
            const wishlist = item.list === "wishlist";
            const scanId = item.confirmedFromScanId;
            const scannedAt = scanId ? scanDates.get(scanId) : undefined;
            const itemPhotos = photos[index] ?? [];
            const savedAs =
              item.release.artist !== page.artist ||
              item.release.title !== page.title
                ? `${item.release.artist} — ${item.release.title}`
                : null;
            return (
              <article className="album-owned" key={item.id}>
                <p>
                  <span
                    className={`status ${wishlist ? "status--review" : "status--success"}`}
                  >
                    <Icon name={wishlist ? "heart" : "collection"} size={14} />
                    {wishlist ? "On your wishlist" : "In your collection"}
                  </span>
                </p>
                <dl className="detail-list">
                  {wishlist ? null : (
                    <div>
                      <dt>Quantity</dt>
                      <dd>{item.copyCount}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Saved</dt>
                    <dd>{new Date(item.createdAt).toLocaleDateString()}</dd>
                  </div>
                  {scanId && scannedAt ? (
                    <div>
                      <dt>Scanned</dt>
                      <dd>
                        <Link href={`/scans/${scanId}`}>
                          {new Date(scannedAt).toLocaleDateString()}
                        </Link>
                      </dd>
                    </div>
                  ) : null}
                  {savedAs ? (
                    <div>
                      <dt>Saved as</dt>
                      <dd>{savedAs}</dd>
                    </div>
                  ) : null}
                </dl>
                {scanId && itemPhotos.length ? (
                  <div className="library-item-photos">
                    {itemPhotos.map((image) => (
                      <div
                        className="library-item-photos__thumb"
                        key={image.id}
                      >
                        <CoverArt
                          image={{ scanId, imageId: image.id }}
                          title={`${page.title}, your photo`}
                          tone={toneForId(image.id)}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
                <Link className="text-button" href={`/library/${item.id}`}>
                  Open your record
                </Link>
              </article>
            );
          })
        ) : (
          <p className="field-help">
            This album isn&rsquo;t in your collection or wishlist.
          </p>
        )}
      </section>

      {official ? (
        <>
          <AlbumTracklist album={official} />
          <AlbumFacts album={official} />
        </>
      ) : null}

      <Pressings pressings={page.pressings} />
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
