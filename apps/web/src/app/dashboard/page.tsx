import Link from "next/link";

import {
  countLibraryItemsForUser,
  listLibraryItemsForUser,
  listScansForUser,
} from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";

import { CoverArt } from "../cover-art";
import { Icon } from "../ui";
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

  return (
    <main className="dashboard-page content-page">
      <header className="dashboard-intake">
        <div className="dashboard-intake__copy">
          <h1>Add a record</h1>
          <p>Use your camera or upload a cover photo.</p>
        </div>
        <div className="dashboard-intake__actions">
          <Link className="primary-button" href="/scan">
            <Icon name="camera" size={19} /> Scan a record
          </Link>
          <Link
            className="text-button dashboard-intake__search"
            href="/discover#discover-search"
          >
            <Icon name="search" size={17} /> Search by artist or album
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
          albums={collection.items}
          count={collectionCount}
          emptyMessage="Records you add to your shelf will appear here."
          href="/collection"
          title="Collection"
        />
        <LibraryPreview
          albums={wishlist.items}
          count={wishlistCount}
          emptyMessage="Records you save for later will appear here."
          href="/wishlist"
          title="Wishlist"
        />
      </div>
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
