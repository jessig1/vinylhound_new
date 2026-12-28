import Link from "next/link";

import {
  countLibraryItemsForUser,
  listLibraryItemsForUser,
  listScansForUser,
} from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { withOfficialMatches } from "@/server/official-match";

import { CoverArt } from "../cover-art";
import { uncheckedOfficialMatchIds } from "../official-match-ids";
import { OfficialMatchResolver } from "../official-match-resolver";
import { Icon } from "../ui";
import { DashboardSearch } from "./dashboard-search";
import { ScanActivityRow } from "./scan-activity-row";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const context = getServerContext();
  const userId = await requireUserId(context);
  const [scans, collection, wishlist, collectionCount, wishlistCount] =
    await Promise.all([
      listScansForUser(context.database.scan, context.database.core, {
        userId,
        limit: 3,
        excludeCanceled: true,
      }),
      // The previews show three records each; the counts come separately.
      listLibraryItemsForUser(context.database.core, context.database.scan, {
        userId,
        list: "collection",
        limit: 3,
      }),
      listLibraryItemsForUser(context.database.core, context.database.scan, {
        userId,
        list: "wishlist",
        limit: 3,
      }),
      countLibraryItemsForUser(context.database.core, {
        userId,
        list: "collection",
      }),
      countLibraryItemsForUser(context.database.core, {
        userId,
        list: "wishlist",
      }),
    ]);
  // Covers come from the cache every user shares, so a warm album shows its
  // official cover on first paint; cold ones fill in through the resolver below.
  const previewItems = await withOfficialMatches(context, userId, [
    ...collection.items,
    ...wishlist.items,
  ]);
  const collectionItems = previewItems.slice(0, collection.items.length);
  const wishlistItems = previewItems.slice(collection.items.length);

  return (
    <main className="dashboard-page content-page">
      <header className="dashboard-intake">
        <h1>Add an album</h1>
        <p>
          Search to open an artist’s discography or save an album straight to
          your collection or wishlist, or scan a cover to identify it.
        </p>
        <div className="dashboard-intake__bar">
          <DashboardSearch />
          <Link className="primary-button dashboard-intake__scan" href="/scan">
            <Icon name="camera" size={19} /> Scan an album
          </Link>
        </div>
      </header>

      <section className="dashboard-section">
        <div className="section-heading">
          <h2>Latest scans</h2>
          <Link href="/scans">
            Scan history <Icon name="arrowRight" size={17} />
          </Link>
        </div>
        {scans.summaries.length ? (
          <div className="scan-list scan-list--activity">
            {scans.summaries.map((scan) => (
              <ScanActivityRow key={scan.scanId} scan={scan} />
            ))}
          </div>
        ) : (
          <DashboardEmpty message="Your scans will appear here after you submit a cover." />
        )}
      </section>

      <div className="dashboard-columns">
        <LibraryPreview
          albums={collectionItems}
          count={collectionCount}
          emptyMessage="Records you add to your shelf will appear here."
          href="/collection"
          title="Collection"
        />
        <LibraryPreview
          albums={wishlistItems}
          count={wishlistCount}
          emptyMessage="Records you save for later will appear here."
          href="/wishlist"
          title="Wishlist"
        />
      </div>
      <OfficialMatchResolver
        itemIds={uncheckedOfficialMatchIds(previewItems)}
      />
    </main>
  );
}

function LibraryPreview({
  albums,
  count,
  emptyMessage,
  href,
  title,
}: {
  albums: Awaited<ReturnType<typeof listLibraryItemsForUser>>["items"];
  count: number;
  emptyMessage: string;
  href: string;
  title: string;
}) {
  return (
    <section className="library-preview">
      <div className="section-heading section-heading--compact">
        <div>
          <h2>{title}</h2>
          <p>
            {count} {count === 1 ? "record" : "records"}
          </p>
        </div>
        <Link href={href}>
          View {title.toLowerCase()} <Icon name="arrowRight" size={17} />
        </Link>
      </div>
      {albums.length ? (
        <div className="album-grid album-grid--preview">
          {albums.map((item) => (
            <Link
              className="album-card"
              href={`/library/${item.id}`}
              key={item.id}
            >
              <CoverArt
                image={item.coverImage}
                officialUrl={item.officialMatch?.coverUrl}
                title={item.release.title}
                tone={toneFor(item.id)}
              />
              <h3>{item.release.title}</h3>
              <p>{item.release.artist}</p>
            </Link>
          ))}
        </div>
      ) : (
        <DashboardEmpty message={emptyMessage} />
      )}
    </section>
  );
}

function DashboardEmpty({ message }: { message: string }) {
  return <p className="dashboard-empty">{message}</p>;
}

const tones = [
  "blue",
  "cream",
  "sun",
  "crosswalk",
  "classroom",
  "chrome",
  "ocean",
  "green",
  "snow",
  "red",
  "rainbow",
  "water",
] as const;

function toneFor(id: string) {
  let value = 0;
  for (const character of id) value = (value + character.charCodeAt(0)) % 997;
  return tones[value % tones.length]!;
}
