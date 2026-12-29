"use client";

import { useState, type KeyboardEvent } from "react";

import type { LibraryCoverImage } from "@vinylhound/contracts";

import { CoverArt } from "../cover-art";
import { Icon } from "../ui";

export interface GallerySlide {
  key: string;
  /** Short caption: "Official cover", "Your photo 2 of 3". */
  label: string;
  officialUrl?: string | null;
  image?: LibraryCoverImage | null;
}

/**
 * The album's pictures: the official cover first, then the user's own photos.
 * One large stage with a thumbnail strip underneath (it scrolls sideways and
 * snaps on a phone), previous/next buttons, and arrow keys on the strip. A
 * lone picture renders as a plain cover with no controls.
 */
export function AlbumGallery({
  slides,
  title,
  tone,
}: {
  slides: GallerySlide[];
  title: string;
  tone: string;
}) {
  const [index, setIndex] = useState(0);
  const count = slides.length;
  const current = slides[Math.min(index, Math.max(count - 1, 0))];

  function go(next: number) {
    if (count < 2) return;
    setIndex((next + count) % count);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      go(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(index - 1);
    }
  }

  return (
    <figure className="album-gallery" onKeyDown={onKeyDown}>
      <div className="album-gallery__stage">
        <CoverArt
          image={current?.image ?? null}
          key={current?.key ?? "empty"}
          officialUrl={current?.officialUrl ?? null}
          title={title}
          tone={tone}
        />
        {count > 1 ? (
          <>
            <button
              aria-label="Previous picture"
              className="album-gallery__nav album-gallery__nav--prev"
              onClick={() => go(index - 1)}
              type="button"
            >
              <Icon name="arrowLeft" size={18} />
            </button>
            <button
              aria-label="Next picture"
              className="album-gallery__nav album-gallery__nav--next"
              onClick={() => go(index + 1)}
              type="button"
            >
              <Icon name="arrowRight" size={18} />
            </button>
          </>
        ) : null}
      </div>
      <figcaption className="album-gallery__caption" aria-live="polite">
        {current?.label ?? "No picture yet"}
      </figcaption>
      {count > 1 ? (
        <div
          aria-label={`${title} pictures`}
          className="album-gallery__thumbs"
          role="group"
        >
          {slides.map((slide, position) => (
            <button
              aria-label={slide.label}
              aria-pressed={position === index}
              className="album-gallery__thumb"
              key={slide.key}
              onClick={() => setIndex(position)}
              type="button"
            >
              <CoverArt
                image={slide.image ?? null}
                officialUrl={slide.officialUrl ?? null}
                title={title}
                tone={tone}
              />
            </button>
          ))}
        </div>
      ) : null}
    </figure>
  );
}
