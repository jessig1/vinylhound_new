import type { LibraryItemResult } from "@vinylhound/contracts";

/**
 * Records nobody has looked up an official cover for yet: the ones a page
 * should ask about. Plain module (not "use client") so server components can
 * call it as well as the client code that does the asking.
 */
export function uncheckedOfficialMatchIds(
  items: readonly Pick<LibraryItemResult, "id" | "officialMatchCheckedAt">[],
) {
  return items
    .filter((item) => !item.officialMatchCheckedAt)
    .map((item) => item.id);
}
