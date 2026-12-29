import type { LibraryItemResult } from "@vinylhound/contracts";

function conditionLabel(value: string) {
  return value
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The viewer's own standing on this record as a row of glanceable facts:
 * quantity, grading, and when it was added. Read from the viewer's own row
 * only. The editable detail lives lower on the page under "Your copy".
 */
export function LibraryItemFacts({ item }: { item: LibraryItemResult }) {
  const wishlist = item.list === "wishlist";
  const grades = item.copies.flatMap((copy) =>
    copy.mediaCondition || copy.sleeveCondition
      ? [
          [
            copy.mediaCondition
              ? `Media ${conditionLabel(copy.mediaCondition)}`
              : null,
            copy.sleeveCondition
              ? `Sleeve ${conditionLabel(copy.sleeveCondition)}`
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
        ]
      : [],
  );
  const firstGrade = grades[0];
  const condition =
    item.copies.length === 0
      ? null
      : (firstGrade ?? "Not graded") +
        (grades.length > 1 ? ` (+${grades.length - 1} more)` : "");

  return (
    <dl className="album-facts-row">
      {wishlist ? null : (
        <div>
          <dt>Quantity</dt>
          <dd>{item.copyCount}</dd>
        </div>
      )}
      {condition ? (
        <div>
          <dt>Condition</dt>
          <dd>{condition}</dd>
        </div>
      ) : null}
      <div>
        <dt>{wishlist ? "Wishlisted" : "Added"}</dt>
        <dd>{new Date(item.createdAt).toLocaleDateString()}</dd>
      </div>
    </dl>
  );
}
