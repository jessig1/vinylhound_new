"use client";

import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import type { DiscoveryAlbumDetail } from "@vinylhound/contracts";

import { Icon } from "../../../ui";
import {
  AlbumFacts,
  AlbumHeader,
  AlbumTracklist,
} from "../../album-detail-view";
import {
  DiscoveryUnavailableError,
  fetchDiscoveryAlbum,
} from "../../discovery-client";
import { backLink } from "../../navigation";
import { AlbumRating } from "../../album-ratings";
import { SaveToLibrary } from "../../save-to-library";

export default function DiscoverAlbumPage() {
  return (
    // useSearchParams needs a Suspense boundary, as on the search page.
    <Suspense fallback={<DiscoverAlbumFallback />}>
      <DiscoverAlbum />
    </Suspense>
  );
}

function DiscoverAlbumFallback() {
  return (
    <main className="content-page discover-page">
      <p className="field-help" role="status">
        Loading album…
      </p>
    </main>
  );
}

function DiscoverAlbum() {
  const params = useParams<{ albumId: string }>();
  const albumId = params.albumId;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Back goes to wherever this album was opened from — the search results, an
  // artist's discography, the dashboard — not always to a blank search.
  const back = backLink(searchParams.get("from"));
  // This page's own address, so an artist opened from here leads back here.
  const here = searchParams.size
    ? `${pathname}?${searchParams.toString()}`
    : pathname;

  const [album, setAlbum] = useState<DiscoveryAlbumDetail | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Try again" to load the same album once more.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError(null);

    fetchDiscoveryAlbum(albumId, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setAlbum(result);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          caught instanceof DiscoveryUnavailableError
            ? "Discovery isn't set up on this deployment."
            : caught instanceof Error
              ? caught.message
              : "That album could not be loaded.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });

    return () => controller.abort();
  }, [albumId, attempt]);

  return (
    <main className="content-page discover-page">
      <Link className="back-link" href={back.href}>
        <Icon name="arrowLeft" size={16} /> {back.label}
      </Link>

      {pending ? (
        <p className="field-help" role="status">
          Loading album…
        </p>
      ) : null}
      {error ? (
        <div className="discover-load-error">
          <p className="form-error" role="alert">
            {error}
          </p>
          <button
            className="secondary-button"
            onClick={() => setAttempt((count) => count + 1)}
            type="button"
          >
            Try again
          </button>
        </div>
      ) : null}

      {album ? (
        <>
          <AlbumHeader album={album} from={here} />

          <section className="discover-detail" aria-label="Rate this album">
            <AlbumRating albumId={album.id} title={album.title} />
          </section>

          <section className="discover-detail" aria-label="Save this record">
            <SaveToLibrary album={album} />
          </section>

          <AlbumTracklist album={album} />
          <AlbumFacts album={album} />
        </>
      ) : null}
    </main>
  );
}
