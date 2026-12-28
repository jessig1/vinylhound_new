import Link from "next/link";

import type { LibraryList, LibrarySort } from "@vinylhound/contracts";
import { LibrarySortSchema } from "@vinylhound/contracts";
import { listLibraryItemsForUser } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { withOfficialMatches } from "@/server/official-match";

import { LibraryGrid } from "./library-grid";
import { LibraryToolbar } from "./library-toolbar";
import { Icon } from "./ui";

export async function LibraryPage({
  description,
  list,
  title,
  searchParams,
}: {
  description: string;
  list: LibraryList;
  title: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = firstValue(params.q);
  const parsedSort = LibrarySortSchema.safeParse(firstValue(params.sort));
  const sort: LibrarySort = parsedSort.success ? parsedSort.data : "recent";

  const context = getServerContext();
  const userId = await requireUserId(context);
  const library = await listLibraryItemsForUser(
    context.database.core,
    context.database.scan,
    { userId, list, query, sort },
  );
  const items = await withOfficialMatches(context, userId, library.items);
  const wishlist = list === "wishlist";

  return (
    <main className="content-page library-page">
      <header className="page-heading">
        <div>
          <p className="section-kicker">
            {wishlist ? "Want list" : "Record shelf"}
          </p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </header>

      <LibraryToolbar
        list={list}
        query={query ?? ""}
        sort={sort}
        title={title}
      />

      {items.length ? (
        <LibraryGrid
          initialCursor={library.nextCursor}
          initialItems={items}
          key={`${list}:${query ?? ""}:${sort}`}
          label={title}
          list={list}
          query={query ?? ""}
          sort={sort}
        />
      ) : (
        <section className="library-empty">
          <span className="upload-card__icon">
            <Icon name={wishlist ? "heart" : "collection"} size={27} />
          </span>
          <h2>
            {query
              ? "No matching records."
              : wishlist
                ? "Nothing on your wishlist yet."
                : "Your shelf is empty."}
          </h2>
          <p>
            {query
              ? "Try a different search, or clear it to see everything."
              : "Scan a cover, review the match, and save the record here."}
          </p>
          {query ? (
            <Link
              className="secondary-button"
              href={`/${list}${sort === "recent" ? "" : `?sort=${sort}`}`}
            >
              Clear search
            </Link>
          ) : (
            <Link className="primary-button" href="/scan">
              <Icon name="camera" size={18} /> Scan an album
            </Link>
          )}
        </section>
      )}
    </main>
  );
}

export function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
