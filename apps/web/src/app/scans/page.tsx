import Link from "next/link";

import { MAX_SCANS_PER_PAGE } from "@vinylhound/contracts";
import { listScansForUser } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";

import { Icon } from "../ui";
import { ScanHistoryList } from "./scan-history-list";

export const dynamic = "force-dynamic";

export default async function ScansPage() {
  const context = getServerContext();
  const userId = await requireUserId(context);
  const { summaries } = await listScansForUser(
    context.database.scan,
    context.database.core,
    { userId, limit: MAX_SCANS_PER_PAGE, excludeCanceled: true },
  );

  return (
    <main className="content-page library-page">
      <header className="page-heading page-heading--row">
        <div>
          <p className="section-kicker">Scan history</p>
          <h1>Recent scans</h1>
          <p>Add matches to your collection or wishlist, or dismiss them.</p>
        </div>
        <Link className="primary-button" href="/scan">
          <Icon name="camera" size={18} /> New scan
        </Link>
      </header>
      {summaries.length ? (
        <ScanHistoryList scans={summaries} />
      ) : (
        <section className="library-empty">
          <span className="upload-card__icon">
            <Icon name="camera" size={27} />
          </span>
          <h2>No scans yet.</h2>
          <p>Scan a cover to see its match history here.</p>
          <Link className="primary-button" href="/scan">
            <Icon name="camera" size={18} /> Scan an album
          </Link>
        </section>
      )}
    </main>
  );
}
