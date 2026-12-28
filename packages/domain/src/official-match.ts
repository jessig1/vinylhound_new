import type { DiscoveryAlbum } from "@vinylhound/contracts";

import { normalizeReleaseIdentityPart } from "./release-identity.ts";

/**
 * Chooses the album a provider search should be trusted to have found, or
 * none.
 *
 * A saved record only gets its official cover from a match this function is
 * *confident* about: a wrong cover is worse than the user's own photo, which
 * is what the record keeps showing when this returns null. Confidence means
 * the artist and the title both agree, ignoring case, punctuation, "the"/"and"
 * and edition suffixes ("Deluxe Edition", "- Remastered"). There is
 * deliberately no fuzzy similarity: a scan whose title was garbled by
 * identification should find nothing, not the nearest album.
 */
export interface OfficialMatchWanted {
  artist: string;
  title: string;
}

export type OfficialMatchCandidate = Pick<
  DiscoveryAlbum,
  "id" | "title" | "artist" | "albumType" | "coverUrl"
>;

const EDITION_KEYWORDS =
  /\b(?:deluxe|expanded|remaster(?:ed)?|anniversary|edition|bonus|reissue|mono|stereo|explicit|clean|special|collector'?s?|version|digital|standard)\b/i;

const ALBUM_TYPE_RANK: Record<DiscoveryAlbum["albumType"], number> = {
  album: 0,
  single: 1,
  compilation: 2,
};

/** "Title (Deluxe Edition)" and "Title - Remastered 2011" both read as "Title". */
function stripEditionSuffix(title: string) {
  return title
    .replace(/[([][^)\]]*[)\]]/g, (segment) =>
      EDITION_KEYWORDS.test(segment) ? " " : segment,
    )
    .replace(/\s[-–—]\s.*$/, (segment) =>
      EDITION_KEYWORDS.test(segment) ? " " : segment,
    );
}

function canonicalTitle(title: string) {
  return normalizeReleaseIdentityPart(stripEditionSuffix(title));
}

/** "The Foo & Bar" and "Foo and Bar" are the same artist. */
function canonicalArtist(artist: string) {
  return normalizeReleaseIdentityPart(artist.replaceAll("&", " and "))
    .split(" ")
    .filter((token) => token && token !== "the" && token !== "and")
    .join(" ");
}

function artistMatches(wanted: string, candidateArtist: string) {
  if (!wanted) return false;
  // Collaborations arrive as one comma-joined string; any credited artist may
  // be the one the user's record is filed under.
  const credited = [candidateArtist, ...candidateArtist.split(",")];
  return credited.some((name) => canonicalArtist(name) === wanted);
}

/**
 * How long "looked, found nothing" is believed for an album (ADR-0037). The
 * answer belongs to the shared album, so one user's lookup spares every other
 * user the same provider call; it ages out so an album Spotify adds later, or
 * one a better title now matches, is found eventually.
 */
export const OFFICIAL_LOOKUP_MEMO_MS = 30 * 24 * 60 * 60 * 1_000;

/** True while an album's last lookup is recent enough not to be repeated. */
export function isOfficialLookupMemoFresh(
  checkedAt: Date | null | undefined,
  now: Date,
): boolean {
  return (
    checkedAt != null &&
    now.getTime() - checkedAt.getTime() < OFFICIAL_LOOKUP_MEMO_MS
  );
}

export function pickOfficialAlbumMatch<T extends OfficialMatchCandidate>(
  wanted: OfficialMatchWanted,
  candidates: readonly T[],
): T | null {
  const wantedArtist = canonicalArtist(wanted.artist);
  const wantedTitle = canonicalTitle(wanted.title);
  const wantedTitleExact = normalizeReleaseIdentityPart(wanted.title);
  if (!wantedArtist || !wantedTitle) return null;

  let best: { candidate: T; score: [number, number, number] } | null = null;
  candidates.forEach((candidate, index) => {
    // The cover is the entire point: a match without one changes nothing.
    if (candidate.coverUrl === null) return;
    if (!artistMatches(wantedArtist, candidate.artist)) return;
    if (canonicalTitle(candidate.title) !== wantedTitle) return;

    const exactTitle =
      normalizeReleaseIdentityPart(candidate.title) === wantedTitleExact;
    const score: [number, number, number] = [
      exactTitle ? 0 : 1,
      ALBUM_TYPE_RANK[candidate.albumType],
      index,
    ];
    if (
      !best ||
      score[0] < best.score[0] ||
      (score[0] === best.score[0] && score[1] < best.score[1]) ||
      (score[0] === best.score[0] &&
        score[1] === best.score[1] &&
        score[2] < best.score[2])
    ) {
      best = { candidate, score };
    }
  });
  return best ? (best as { candidate: T }).candidate : null;
}
