"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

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
import { SaveToLibrary } from "../../save-to-library";

export default function DiscoverAlbumPage() {
  const params = useParams<{ albumId: string }>();
  const albumId = params.albumId;

  const [album, setAlbum] = useState<DiscoveryAlbumDetail | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  }, [albumId]);

  return (
    <main className="content-page discover-page">
      <Link className="back-link" href="/discover">
        <Icon name="arrowLeft" size={16} /> Back to search
      </Link>

      {pending ? (
        <p className="field-help" role="status">
          Loading album…
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {album ? (
        <>
          <AlbumHeader album={album} />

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
