import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import type { DiscoveryAlbum } from "@vinylhound/contracts";
import {
  buildTasteProfile,
  COMMUNITY_MIN_RATERS,
  formatAverageRating,
} from "@vinylhound/domain";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import {
  loadRatingsOverview,
  loadRecommendations,
  nameAlbums,
  type RatingsOverview,
} from "@/server/discover-insights";
import {
  FIRST_ALBUMS,
  type RecommendedAlbum,
  type RecommendedArtist,
} from "@/server/recommendations";

import { RatingStars } from "../rating-stars";
import { Icon } from "../ui";
import { AlbumGenres } from "./album-genres";
import { DiscoveryArt } from "./discovery-art";

/**
 * What Discover shows before a search (ADR-0039): a few recommendations, and the
 * viewer's ratings and the community's favorites as one-line rows that open for
 * the detail. The only individual ratings here are the viewer's own; the
 * community is an average and a count per album.
 */
export async function DiscoverInsights() {
  const context = getServerContext();
  const userId = await requireUserId(context);
  const overview = await loadRatingsOverview(context, userId);
  return (
    <div className="discover-groups discover-insights">
      <Suspense fallback={<RecommendationsLoading />}>
        <RecommendationsSection overview={overview} userId={userId} />
      </Suspense>
      <YourRatings overview={overview} userId={userId} />
      <CommunityFavorites overview={overview} userId={userId} />
    </div>
  );
}

function RecommendationsPanel({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="recommended" className="discover-group">
      <div className="review-section-heading">
        <div>
          <p className="section-kicker">For you</p>
          <h2 id="recommended">Recommended for you</h2>
        </div>
      </div>
      {children}
    </section>
  );
}

function RecommendationsLoading() {
  return (
    <RecommendationsPanel>
      <p className="field-help" role="status">
        Finding albums you might like&hellip;
      </p>
    </RecommendationsPanel>
  );
}

async function RecommendationsSection({
  overview,
  userId,
}: {
  overview: RatingsOverview;
  userId: string;
}) {
  const result = await loadRecommendations(
    getServerContext(),
    userId,
    overview,
  );
  if (result.state === "unavailable") {
    return (
      <RecommendationsPanel>
        <p className="empty-candidate-copy">
          {result.reason === "not_configured"
            ? "Recommendations use Spotify, which isn’t set up on this deployment."
            : "Recommendations couldn’t be loaded right now. Try again in a moment."}
        </p>
      </RecommendationsPanel>
    );
  }

  const { status, albums, artists } = result.recommendations;
  if (status === "needs_ratings" || (!albums.length && !artists.length)) {
    return (
      <RecommendationsPanel>
        <p className="empty-candidate-copy">
          {status === "needs_ratings"
            ? "Search for a few albums you know and rate them, and recommendations show up here."
            : "Nothing new to recommend yet. Give more albums 4 or 5 stars to widen the search."}
        </p>
      </RecommendationsPanel>
    );
  }

  const shown = albums.slice(0, FIRST_ALBUMS);
  const more = albums.slice(FIRST_ALBUMS);
  const hidden = [
    more.length ? plural(more.length, "more album") : null,
    artists.length ? plural(artists.length, "artist") : null,
  ].filter(Boolean);
  return (
    <RecommendationsPanel>
      {shown.length ? (
        <RecommendedAlbums albums={shown} label="Recommended albums" />
      ) : null}
      {hidden.length ? (
        <details className="insight-more">
          <summary>Show {hidden.join(" and ")}</summary>
          {more.length ? (
            <RecommendedAlbums albums={more} label="More recommended albums" />
          ) : null}
          {artists.length ? (
            <>
              <h3 className="insight-subheading">Artists to explore</h3>
              <RecommendedArtists artists={artists} />
            </>
          ) : null}
        </details>
      ) : null}
    </RecommendationsPanel>
  );
}

function RecommendedAlbums({
  albums,
  label,
}: {
  albums: RecommendedAlbum[];
  label: string;
}) {
  return (
    <ul aria-label={label} className="discovery-grid insight-list">
      {albums.map(({ album, why }) => (
        <li key={album.id}>
          <AlbumTile album={album} spotifyAlbumId={album.id} />
          <details className="insight-why">
            <summary aria-label={`Why ${album.title}?`}>Why this?</summary>
            <ul>
              {why.artist ? (
                <li>
                  {why.artist.rating === null
                    ? `You saved ${why.artist.albumTitle}`
                    : `You gave ${why.artist.albumTitle} ${plural(why.artist.rating, "star")}`}
                </li>
              ) : null}
              {why.genres.length ? (
                <li>Genres you like: {why.genres.slice(0, 3).join(", ")}</li>
              ) : null}
              {why.community ? (
                <li>
                  Community average {formatAverageRating(why.community.average)}{" "}
                  from {why.community.count} ratings
                </li>
              ) : null}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}

function RecommendedArtists({ artists }: { artists: RecommendedArtist[] }) {
  return (
    <ul
      aria-label="Recommended artists"
      className="discovery-grid insight-list"
    >
      {artists.map(({ artist, genres }) => (
        <li key={artist.id}>
          <Link
            className="discovery-card"
            href={`/discover/artists/${artist.id}`}
          >
            <DiscoveryArt
              id={artist.id}
              shape="circle"
              title={artist.name}
              url={artist.imageUrl}
            />
            <span className="discovery-card__body">
              <strong>{artist.name}</strong>
              <AlbumGenres genres={genres} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A row that says the gist and opens for the rest. */
function InsightPanel({
  title,
  gist,
  children,
}: {
  title: string;
  gist: string;
  children: ReactNode;
}) {
  return (
    <details className="insight-panel">
      <summary>
        <span>
          <h2>{title}</h2>
          <small>{gist}</small>
        </span>
        <Icon name="chevronRight" size={18} />
      </summary>
      <div className="insight-panel__body">{children}</div>
    </details>
  );
}

function YourRatings({
  overview,
  userId,
}: {
  overview: RatingsOverview;
  userId: string;
}) {
  const { summary, yours } = overview;
  if (!summary.count || summary.average === null) {
    return (
      <InsightPanel title="Your ratings" gist="Nothing rated yet">
        <p className="empty-candidate-copy">
          Rate an album from 1 to 5 stars in your{" "}
          <Link href="/collection">collection</Link>, your{" "}
          <Link href="/wishlist">wishlist</Link> or any search result here.
        </p>
      </InsightPanel>
    );
  }

  const most = Math.max(...summary.distribution);
  return (
    <InsightPanel
      gist={`${plural(summary.count, "album")} · ${formatAverageRating(summary.average)} average`}
      title="Your ratings"
    >
      <ol aria-label="Albums by your rating" className="ratings-distribution">
        {[5, 4, 3, 2, 1].map((stars) => {
          const count = summary.distribution[stars - 1] ?? 0;
          return (
            <li key={stars}>
              <span>{plural(stars, "star")}</span>
              <span aria-hidden="true" className="ratings-distribution__bar">
                <span style={{ width: `${(count / most) * 100}%` }} />
              </span>
              <span className="ratings-distribution__count">{count}</span>
            </li>
          );
        })}
      </ol>
      <Suspense fallback={<AlbumsLoading />}>
        <RatedAlbums
          entries={yours}
          heading="Your highest rated"
          overview={overview}
          showGenres
          userId={userId}
        />
      </Suspense>
    </InsightPanel>
  );
}

function CommunityFavorites({
  overview,
  userId,
}: {
  overview: RatingsOverview;
  userId: string;
}) {
  const { community, ratings } = overview;
  const mine = new Map(
    ratings.map((entry) => [entry.spotifyAlbumId, entry.rating]),
  );
  return (
    <InsightPanel
      gist={
        community.length
          ? `${plural(community.length, "album")} everyone rates highly`
          : "Not enough ratings yet"
      }
      title="Community favorites"
    >
      {community.length ? (
        <Suspense fallback={<AlbumsLoading />}>
          <RatedAlbums
            entries={community.map(({ spotifyAlbumId }) => ({
              spotifyAlbumId,
              rating: mine.get(spotifyAlbumId) ?? null,
            }))}
            overview={overview}
            userId={userId}
          />
        </Suspense>
      ) : null}
      <p className="field-help">
        An album appears here once at least {COMMUNITY_MIN_RATERS} people have
        rated it. Only the average and the number of ratings are shown, never
        who. Your ratings count toward it anonymously.{" "}
        <Link href="/privacy">Privacy notice</Link>
      </p>
    </InsightPanel>
  );
}

function AlbumsLoading() {
  return (
    <p className="field-help" role="status">
      Loading albums&hellip;
    </p>
  );
}

/** Rated albums with the viewer's stars and the community's average. */
async function RatedAlbums({
  entries,
  overview,
  userId,
  heading,
  showGenres = false,
}: {
  entries: Array<{ spotifyAlbumId: string; rating: number | null }>;
  overview: RatingsOverview;
  userId: string;
  heading?: string;
  /** Also say which genres the viewer rates highest. */
  showGenres?: boolean;
}) {
  const { albums, unavailable } = await nameAlbums(
    getServerContext(),
    userId,
    entries.map((entry) => entry.spotifyAlbumId),
  );
  const genres = showGenres ? favoriteGenres(entries, albums) : [];
  return (
    <>
      {genres.length ? (
        <p className="field-help">
          Genres you rate highest: {genres.join(", ")}
        </p>
      ) : null}
      {heading ? <h3 className="insight-subheading">{heading}</h3> : null}
      {unavailable ? (
        <p className="field-help" role="status">
          Some titles and covers couldn&rsquo;t be loaded from Spotify just now.
          The ratings are unaffected.
        </p>
      ) : null}
      <ul
        aria-label={heading ?? "Albums the community rates highest"}
        className="discovery-grid insight-list"
      >
        {entries.map(({ spotifyAlbumId, rating }) => {
          const community = overview.communityById.get(spotifyAlbumId);
          return (
            <li key={spotifyAlbumId}>
              <AlbumTile
                album={albums.get(spotifyAlbumId) ?? null}
                spotifyAlbumId={spotifyAlbumId}
              />
              <div className="insight-tile__meta">
                {rating ? (
                  <span className="insight-tile__yours">
                    <RatingStars rating={rating} size={13} />
                    <span>Your rating</span>
                  </span>
                ) : null}
                {community ? (
                  <span>
                    Community {formatAverageRating(community.average)} from{" "}
                    {community.count} ratings
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function favoriteGenres(
  entries: ReadonlyArray<{ spotifyAlbumId: string; rating: number | null }>,
  albums: ReadonlyMap<string, DiscoveryAlbum>,
) {
  return buildTasteProfile(
    entries.flatMap(({ spotifyAlbumId, rating }) => {
      const album = albums.get(spotifyAlbumId);
      const artistId = album?.artistIds[0];
      return album && artistId && rating
        ? [
            {
              artistId,
              artistName: album.artist,
              albumTitle: album.title,
              genres: album.genres ?? [],
              rating,
            },
          ]
        : [];
    }),
  ).genres.slice(0, 5);
}

function AlbumTile({
  spotifyAlbumId,
  album,
}: {
  spotifyAlbumId: string;
  /** `null` when Spotify did not name the album. */
  album: DiscoveryAlbum | null;
}) {
  return (
    <Link
      className="discovery-card"
      href={`/discover/albums/${spotifyAlbumId}`}
    >
      <DiscoveryArt
        id={spotifyAlbumId}
        title={album?.title ?? "Album"}
        url={album?.coverUrl ?? null}
      />
      <span className="discovery-card__body">
        <strong>{album?.title ?? "Album details unavailable"}</strong>
        {album ? <small>{album.artist}</small> : null}
        {album?.releaseYear ? <small>{album.releaseYear}</small> : null}
        <AlbumGenres genres={album?.genres} />
      </span>
    </Link>
  );
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
