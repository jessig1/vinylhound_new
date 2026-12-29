import type { LibraryItemResult } from "@vinylhound/contracts";

import { Icon } from "../ui";

/** The pressing facts recorded for this release, and its catalog link. */
export function RecordPressingDetails({ item }: { item: LibraryItemResult }) {
  const facts = releaseFacts(item);
  return (
    <>
      {facts.length ? (
        <dl className="detail-list">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="field-help">
          No edition details were recorded for this release. Open the original
          scan to add them.
        </p>
      )}
      <CatalogLink item={item} />
      <p className="pressing-note">
        <Icon name="info" size={16} /> A cover identifies a release concept.
        Only edition details you verified from the record itself prove a
        specific pressing.
      </p>
    </>
  );
}

function CatalogLink({ item }: { item: LibraryItemResult }) {
  const reference = item.release.catalogReference;
  // Only https links are rendered: the reference travels through a client-sent
  // confirmation body, so its URL is not trusted as an href by default.
  if (!reference || !reference.sourceUrl.startsWith("https://")) {
    return (
      <p className="field-help">
        No catalog release is linked to this record yet.
      </p>
    );
  }
  return (
    <p className="catalog-link">
      <a href={reference.sourceUrl} rel="noreferrer noopener" target="_blank">
        View this{" "}
        {reference.provider === "spotify"
          ? "album on Spotify"
          : "edition on MusicBrainz"}
      </a>{" "}
      <small>
        Matched {new Date(reference.fetchedAt).toLocaleDateString()}
      </small>
    </p>
  );
}

function releaseFacts(item: LibraryItemResult) {
  const { release } = item;
  const entries: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string | number | null) => {
    if (value !== null && value !== "")
      entries.push({ label, value: String(value) });
  };

  add("Released", release.releaseDate ?? release.releaseYear);
  add("Label", release.label);
  add("Catalog number", release.catalogNumber);
  add("Format", release.format);
  add("Country", release.country);
  add("Packaging", release.packaging);
  add("Status", release.releaseStatus);
  add("Barcode", release.barcode);
  return entries;
}
