import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DatabaseCommandError,
  getLibraryItemForUser,
  listScanImagesForUser,
} from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { withOfficialMatches } from "@/server/official-match";

import { toneForId } from "../../library-album-card";
import { AddLibraryCopy } from "../../library-copy-add";
import { LibraryCopyEditor } from "../../library-copy-editor";
import { LibraryItemActions } from "../../library-item-actions";
import { LibraryNotesEditor } from "../../library-notes-editor";
import { uncheckedOfficialMatchIds } from "../../official-match-ids";
import { OfficialMatchResolver } from "../../official-match-resolver";
import { RatingControl } from "../../rating-control";
import { Icon } from "../../ui";
import {
  LibraryItemDiscoveryProvider,
  LibraryItemRelatedAlbums,
  LibraryItemMeta,
  LibraryItemTracklist,
} from "../library-item-discovery";
import { AlbumGallery, type GallerySlide } from "../album-gallery";
import { LibraryItemFacts } from "../library-item-summary";
import { LibraryListSwitch } from "../library-list-switch";
import { ManageRecord, ManageSection } from "../manage-record";
import { RecordPressingDetails } from "../record-pressing-details";
import { OfficialMatchControl } from "../official-match-control";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LibraryItemPage({
  params,
}: {
  params: Promise<{ itemId: string }>;
}) {
  const { itemId } = await params;
  if (!UUID_PATTERN.test(itemId)) notFound();

  const context = getServerContext();
  const userId = await requireUserId(context);
  const stored = await getLibraryItemForUser(
    context.database.core,
    context.database.scan,
    { userId, itemId },
  ).catch((error: unknown) => {
    if (error instanceof DatabaseCommandError && error.code === "not_found") {
      notFound();
    }
    throw error;
  });
  // The official cover and Spotify page come from the cache every user shares.
  const [item = stored] = await withOfficialMatches(context, userId, [stored]);

  const { release } = item;
  const wishlist = item.list === "wishlist";
  const scanId = item.confirmedFromScanId;
  const scanImages = scanId
    ? await listScanImagesForUser(context.database.scan, { userId, scanId })
    : [];

  const slides: GallerySlide[] = [];
  if (item.officialMatch?.coverUrl) {
    slides.push({
      key: "official",
      label: "Official cover · Spotify",
      officialUrl: item.officialMatch.coverUrl,
      // If the official image fails to load, the user's first photo stands in.
      image:
        scanImages[0] && scanId ? { scanId, imageId: scanImages[0].id } : null,
    });
  }
  if (scanId) {
    scanImages.forEach((image, position) => {
      slides.push({
        key: image.id,
        label: `Your photo ${position + 1} of ${scanImages.length}`,
        image: { scanId, imageId: image.id },
      });
    });
  }
  if (!slides.length) {
    slides.push({
      key: "cover",
      label: "Your cover",
      image: item.coverImage,
    });
  }

  return (
    <main className="content-page library-item-page">
      <Link className="back-link" href={`/${item.list}`}>
        <Icon name="arrowLeft" size={17} />
        Back to {wishlist ? "wishlist" : "collection"}
      </Link>

      <LibraryItemDiscoveryProvider
        catalogReference={release.catalogReference}
        officialAlbumId={item.officialAlbumId ?? null}
        officialMatch={item.officialMatch ?? null}
      >
        <div className="album-view">
          <div className="album-view__top">
            <div className="album-view__gallery">
              <AlbumGallery
                slides={slides}
                title={release.title}
                tone={toneForId(item.id)}
              />
            </div>

            <div className="album-view__summary">
              <header className="album-view__heading">
                <p className="section-kicker">
                  {item.officialAlbumId ? "Album" : "Custom entry"}
                </p>
                <h1>{release.title}</h1>
                <p className="album-view__artist">{release.artist}</p>
                <LibraryItemMeta />
                <div className="album-view__links">
                  {item.officialMatch?.sourceUrl ? (
                    <a
                      className="text-button"
                      href={item.officialMatch.sourceUrl}
                      rel="noreferrer noopener"
                      target="_blank"
                    >
                      Open on Spotify
                    </a>
                  ) : null}
                  {item.albumId ? (
                    <Link
                      className="text-button"
                      href={`/albums/${item.albumId}`}
                    >
                      {item.officialAlbumId
                        ? "Shared album page"
                        : "Album page (custom entry)"}
                    </Link>
                  ) : null}
                </div>
                {item.officialAlbumId ? null : (
                  <p className="field-help">
                    Not matched to an official album, so there is no official
                    cover, tracklist or related albums yet.
                  </p>
                )}
              </header>

              <section
                className="album-view__yours-panel"
                aria-labelledby="your-record-title"
              >
                <div className="album-view__yours-head">
                  <h2 id="your-record-title">Your record</h2>
                  <ManageRecord title={release.title}>
                    {wishlist ? null : (
                      <ManageSection
                        title={
                          item.copyCount === 0
                            ? "No copies recorded"
                            : `${item.copyCount} physical ${item.copyCount === 1 ? "copy" : "copies"}`
                        }
                        description="Grade each copy and note where it lives."
                      >
                        {item.copies.length ? (
                          <div className="copy-list">
                            {item.copies.map((copy, index) => (
                              <LibraryCopyEditor
                                copy={copy}
                                copyCount={item.copyCount}
                                index={index + 1}
                                itemId={item.id}
                                key={copy.id}
                              />
                            ))}
                          </div>
                        ) : (
                          // Reached only by removing the last copy: every way
                          // into the collection records one. The record stays
                          // owned until the user says otherwise (ADR-0024).
                          <p className="field-help">
                            Every copy of this record has been removed. It stays
                            in your collection until you move it to your
                            wishlist or remove it below; if you still own a
                            copy, add it here.
                          </p>
                        )}
                        <AddLibraryCopy
                          copyCount={item.copyCount}
                          itemId={item.id}
                        />
                      </ManageSection>
                    )}

                    <ManageSection title="Notes">
                      <LibraryNotesEditor itemId={item.id} notes={item.notes} />
                    </ManageSection>

                    {item.officialMatch || item.officialMatchCheckedAt ? (
                      <ManageSection title="Official cover">
                        <OfficialMatchControl
                          checked={Boolean(item.officialMatchCheckedAt)}
                          hasPhoto={scanImages.length > 0}
                          itemId={item.id}
                          officialMatch={item.officialMatch ?? null}
                        />
                      </ManageSection>
                    ) : null}

                    <ManageSection title="Pressing details">
                      <RecordPressingDetails item={item} />
                      {item.confirmedFromScanId ? (
                        <Link
                          className="text-button"
                          href={`/scans/${item.confirmedFromScanId}`}
                        >
                          View the original scan
                        </Link>
                      ) : null}
                    </ManageSection>

                    <ManageSection title="Remove">
                      <LibraryItemActions
                        copyCount={item.copyCount}
                        itemId={item.id}
                        list={item.list}
                        showMove={false}
                        title={release.title}
                      />
                    </ManageSection>
                  </ManageRecord>
                </div>
                <RatingControl itemId={item.id} rating={item.rating} />
                <LibraryListSwitch
                  copyCount={item.copyCount}
                  itemId={item.id}
                  list={item.list}
                />
                <LibraryItemFacts item={item} />
                {item.notes ? (
                  <p className="album-view__notes">{item.notes}</p>
                ) : null}
              </section>
            </div>

            <div className="album-view__main">
              <LibraryItemTracklist />
            </div>
          </div>
          <div className="album-view__related">
            <LibraryItemRelatedAlbums />
          </div>
        </div>
      </LibraryItemDiscoveryProvider>
      <OfficialMatchResolver
        itemIds={uncheckedOfficialMatchIds([item])}
        refreshOnNoMatch
      />
    </main>
  );
}
