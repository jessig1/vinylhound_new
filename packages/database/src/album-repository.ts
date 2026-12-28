import { and, asc, eq, inArray } from "drizzle-orm";

import type { CoreDatabase, ScanDatabase } from "./database.ts";
import { DatabaseCommandError } from "./scan-repository.ts";
import { albums, releases, scans } from "./schema.ts";

/** Name variants and pressings listed on one album page are bounded. */
const MAX_ALBUM_VARIANTS = 50;
const MAX_ALBUM_PRESSINGS = 12;

/**
 * A pressing someone recorded under an album. These are the shared facts of a
 * `releases` row only (what the edition is), never anything a user typed about
 * their own copy: notes, photos and condition live on the user's own rows.
 */
export interface AlbumPressing {
  id: string;
  releaseYear: number | null;
  releaseDate: string | null;
  country: string | null;
  format: string | null;
  packaging: string | null;
  releaseStatus: string | null;
  label: string | null;
  catalogNumber: string | null;
  barcode: string | null;
}

export interface AlbumPage {
  id: string;
  artist: string;
  title: string;
  /** The verified Spotify album, or null for a custom entry. */
  spotifyAlbumId: string | null;
  /**
   * The album row the page lives at. Several rows can point at one Spotify
   * album (two spellings of the same name); the oldest one is canonical so a
   * shared link is stable, and the others redirect to it (ADR-0037).
   */
  canonicalAlbumId: string;
  /** Every album row the page stands for: the canonical one and its variants. */
  albumIds: string[];
  pressings: AlbumPressing[];
}

/**
 * What the shared album page shows to every signed-in user: the album's names
 * and link, and the pressings recorded under it. Nothing here is read from a
 * user's own library rows, so it is the same for everyone.
 */
export async function getAlbumPage(
  db: Pick<CoreDatabase, "select">,
  input: { albumId: string },
): Promise<AlbumPage> {
  const [album] = await db
    .select({
      id: albums.id,
      artist: albums.artist,
      title: albums.title,
      spotifyAlbumId: albums.spotifyAlbumId,
    })
    .from(albums)
    .where(eq(albums.id, input.albumId));
  if (!album) {
    throw new DatabaseCommandError("not_found", "Album not found.");
  }

  let canonical = { id: album.id, artist: album.artist, title: album.title };
  let albumIds = [album.id];
  if (album.spotifyAlbumId) {
    const variants = await db
      .select({ id: albums.id, artist: albums.artist, title: albums.title })
      .from(albums)
      .where(eq(albums.spotifyAlbumId, album.spotifyAlbumId))
      .orderBy(asc(albums.createdAt), asc(albums.id))
      .limit(MAX_ALBUM_VARIANTS);
    const [oldest] = variants;
    if (oldest) {
      canonical = oldest;
      albumIds = variants.map((variant) => variant.id);
      // A row beyond the variant cap is still a valid page of its own.
      if (!albumIds.includes(album.id)) albumIds.push(album.id);
    }
  }

  const pressings = await db
    .select({
      id: releases.id,
      releaseYear: releases.releaseYear,
      releaseDate: releases.releaseDate,
      country: releases.country,
      format: releases.format,
      packaging: releases.packaging,
      releaseStatus: releases.releaseStatus,
      label: releases.label,
      catalogNumber: releases.catalogNumber,
      barcode: releases.barcode,
    })
    .from(releases)
    .where(inArray(releases.albumId, albumIds))
    .orderBy(asc(releases.createdAt), asc(releases.id))
    .limit(MAX_ALBUM_PRESSINGS);

  return {
    id: album.id,
    artist: canonical.artist,
    title: canonical.title,
    spotifyAlbumId: album.spotifyAlbumId,
    canonicalAlbumId: canonical.id,
    albumIds,
    pressings,
  };
}

/**
 * When the user's own scans were taken, by scan ID, so a record can say
 * "scanned on" next to its link. Scans that are not the user's are absent
 * rather than an error.
 */
export async function getScanDatesForUser(
  scanDb: Pick<ScanDatabase, "select">,
  input: { userId: string; scanIds: readonly string[] },
): Promise<Map<string, string>> {
  const scanIds = [...new Set(input.scanIds)];
  if (!scanIds.length) return new Map();
  const rows = await scanDb
    .select({ id: scans.id, createdAt: scans.createdAt })
    .from(scans)
    .where(and(eq(scans.userId, input.userId), inArray(scans.id, scanIds)));
  return new Map(rows.map((row) => [row.id, row.createdAt.toISOString()]));
}
