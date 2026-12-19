"use client";

import { useEffect, useRef, useState } from "react";

import {
  parseResponse,
  SignedImageReadSchema,
  type LibraryCoverImage,
} from "@vinylhound/contracts";

/**
 * Renders the tone placeholder immediately and layers the real cover over it,
 * so a slow or missing image never shifts layout.
 *
 * The cover is the record's official artwork when it has one (`officialUrl`, a
 * public provider URL that needs no request of its own) and otherwise the
 * user's own photo of it, whose signed URL is requested only when the artwork
 * nears the viewport: a full library page can hold 100 covers, and each one
 * costs its own request. If the official image cannot load, the photo takes
 * over rather than leaving a blank cover.
 */
export function CoverArt({
  image,
  officialUrl = null,
  title,
  tone,
}: {
  image: LibraryCoverImage | null;
  officialUrl?: string | null;
  title: string;
  tone: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  // Remembers which URL failed rather than a bare flag, so a record that is
  // re-matched to a different cover gets a fresh try.
  const [failedOfficialUrl, setFailedOfficialUrl] = useState<string | null>(
    null,
  );
  const official =
    officialUrl && officialUrl !== failedOfficialUrl ? officialUrl : null;

  // The server renders the official image, so the browser starts loading it
  // before React attaches `onError`: an image that has already failed by the
  // time this runs would never report it. `complete` with no pixels is that
  // case.
  useEffect(() => {
    const element = picture.current;
    if (official && element?.complete && element.naturalWidth === 0) {
      setFailedOfficialUrl(official);
    }
  }, [official]);

  useEffect(() => {
    const element = container.current;
    if (!element || !image || official || visible) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [image, official, visible]);

  useEffect(() => {
    if (!image || official || !visible) return;
    let cancelled = false;
    void fetch(
      `/api/v1/scans/${image.scanId}/images/${image.imageId}/thumbnail`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error("Cover unavailable");
        return parseResponse(SignedImageReadSchema, await response.json());
      })
      .then((read) => {
        if (!cancelled) setUrl(read.url);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [image, official, visible]);

  const shown = official ?? url;
  return (
    <div
      aria-label={`${title} cover artwork`}
      className={`album-art album-art--${tone}`}
      ref={container}
      role="img"
    >
      <span>{title}</span>
      {shown ? (
        <img
          alt=""
          className="album-art__photo"
          loading={official ? "lazy" : undefined}
          onError={() =>
            official ? setFailedOfficialUrl(official) : setUrl(null)
          }
          ref={picture}
          src={shown}
        />
      ) : null}
    </div>
  );
}
