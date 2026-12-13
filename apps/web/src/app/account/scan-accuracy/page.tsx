import Link from "next/link";

import {
  countScanDispositions,
  listConfirmedScanSignals,
  type ConfirmedScanSignalRow,
  type ScanDispositionCounts,
} from "@vinylhound/database";
import {
  classifyScanOutcome,
  summarizeScanOutcomes,
  type CaptureMethodKey,
  type OutcomeCounts,
  type ScanOutcomeLabel,
  type ScanOutcomeSummary,
} from "@vinylhound/domain";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";

import { Icon } from "../../ui";

export const dynamic = "force-dynamic";

const RECENT_NON_MATCHES = 15;

const LABELS: Record<ScanOutcomeLabel, string> = {
  matched: "Matched",
  near_miss: "Near miss (#2 or #3)",
  corrected: "Corrected after review",
  missed: "Missed (entered manually)",
  marked_wrong: "Marked wrong",
  no_candidates: "No suggestions",
};

const CAPTURE_METHODS: Record<CaptureMethodKey, string> = {
  camera_shutter: "Shutter",
  camera_auto: "Automatic capture",
  file_upload: "File upload",
  unknown: "Unknown (older scans)",
};

/**
 * ADR-0035: identification outcomes derived from confirmations. Everyone
 * sees their own; allowlisted operators also see cross-user counts only.
 */
export default async function ScanAccuracyPage() {
  const context = getServerContext();
  const userId = await requireUserId(context);
  const operator = context.config.SCAN_STATS_OPERATOR_USER_IDS.includes(userId);
  const db = context.database.scan;
  const [own, ownDispositions, all, allDispositions] = await Promise.all([
    listConfirmedScanSignals(db, { userId }),
    countScanDispositions(db, { userId }),
    operator ? listConfirmedScanSignals(db, {}) : null,
    operator ? countScanDispositions(db, {}) : null,
  ]);
  const nonMatches = own
    .filter((signal) => classifyScanOutcome(signal) !== "matched")
    .slice(0, RECENT_NON_MATCHES);

  return (
    <main className="content-page account-page">
      <header className="page-heading">
        <div>
          <p className="section-kicker">Account</p>
          <h1>Scan accuracy</h1>
          <p>
            How often the suggested album matched what you saved. A match
            compares artist and title only; it never confirms a pressing.
          </p>
        </div>
      </header>

      {own.length ? (
        <OutcomeCards
          dispositions={ownDispositions}
          summary={summarizeScanOutcomes(own)}
        />
      ) : (
        <p>Confirm a scan, or mark one wrong, to start measuring accuracy.</p>
      )}

      {nonMatches.length ? (
        <section className="settings-card accuracy-misses">
          <div className="settings-card__heading">
            <span>
              <Icon name="info" />
            </span>
            <div>
              <h2>Recent non-matches</h2>
              <p>What was suggested, and what you saved instead</p>
            </div>
          </div>
          <ol>
            {nonMatches.map((signal) => (
              <NonMatch key={signal.scanId} signal={signal} />
            ))}
          </ol>
        </section>
      ) : null}

      {all && allDispositions ? (
        <section aria-labelledby="all-users-heading" className="accuracy-all">
          <h2 id="all-users-heading">All users</h2>
          <p>
            Operator view: counts only, without other people&apos;s album
            titles, images, or fingerprints.{" "}
            {new Set(all.map((signal) => signal.userId)).size} users have
            confirmed scans; {allDispositions.users} have scanned.
          </p>
          <OutcomeCards
            dispositions={allDispositions}
            summary={summarizeScanOutcomes(all)}
          />
        </section>
      ) : null}

      <Link className="text-button" href="/account">
        <Icon name="arrowLeft" size={18} /> Back to account
      </Link>
    </main>
  );
}

function OutcomeCards({
  summary,
  dispositions,
}: {
  summary: ScanOutcomeSummary;
  dispositions: ScanDispositionCounts;
}) {
  return (
    <div className="account-grid">
      <section className="settings-card">
        <div className="settings-card__heading">
          <span>
            <Icon name="check" />
          </span>
          <div>
            <h2>Identification</h2>
            <p>{summary.overall.total} labeled scans</p>
          </div>
        </div>
        {(Object.keys(LABELS) as ScanOutcomeLabel[]).map((label) => (
          <StatRow
            key={label}
            label={LABELS[label]}
            value={summary.overall[label]}
          />
        ))}
        <StatRow label="Top-1 rate" value={percent(summary.topOneRate)} />
        <StatRow label="Top-3 rate" value={percent(summary.topThreeRate)} />
      </section>

      <section className="settings-card">
        <div className="settings-card__heading">
          <span>
            <Icon name="camera" />
          </span>
          <div>
            <h2>By capture method</h2>
            <p>Matched of labeled</p>
          </div>
        </div>
        {summary.byCaptureMethod.map(({ key, counts }) => (
          <StatRow
            key={key}
            label={CAPTURE_METHODS[key]}
            value={matchedOf(counts)}
          />
        ))}
      </section>

      <section className="settings-card">
        <div className="settings-card__heading">
          <span>
            <Icon name="sparkle" />
          </span>
          <div>
            <h2>By model and prompt</h2>
            <p>Matched of labeled</p>
          </div>
        </div>
        {summary.byModel.map(({ key, counts }) => (
          <StatRow key={key} label={key} value={matchedOf(counts)} />
        ))}
        <StatRow
          label="Average confidence when matched"
          value={percent(summary.averageConfidence.matched)}
        />
        <StatRow
          label="Average confidence otherwise"
          value={percent(summary.averageConfidence.notMatched)}
        />
      </section>

      <section className="settings-card">
        <div className="settings-card__heading">
          <span>
            <Icon name="clock" />
          </span>
          <div>
            <h2>Other scans</h2>
            <p>Not confirmed or marked, so not labeled</p>
          </div>
        </div>
        <StatRow label="Awaiting review" value={dispositions.awaitingReview} />
        <StatRow
          label="Dismissed after a result"
          value={dispositions.dismissed}
        />
        <StatRow
          label="Discarded before analysis"
          value={dispositions.discardedBeforeAnalysis}
        />
        <StatRow label="Failed" value={dispositions.failed} />
        <StatRow label="In progress" value={dispositions.inProgress} />
      </section>
    </div>
  );
}

function NonMatch({ signal }: { signal: ConfirmedScanSignalRow }) {
  const label = classifyScanOutcome(signal);
  return (
    <li>
      <Link href={`/scans/${signal.scanId}`}>
        <strong>{LABELS[label]}</strong>
        <span>
          Suggested:{" "}
          {signal.topArtist && signal.topTitle
            ? `${signal.topArtist} — ${signal.topTitle}${
                signal.topConfidence === null
                  ? ""
                  : ` (${percent(signal.topConfidence)})`
              }`
            : "nothing"}
        </span>
        <span>
          {signal.savedArtist
            ? `Saved: ${signal.savedArtist} — ${signal.savedTitle}`
            : "Correct album not entered yet"}
        </span>
        <small>
          {CAPTURE_METHODS[signal.captureMethod]} ·{" "}
          {signal.labeledAt.toISOString().slice(0, 10)}
          {signal.perceptualHash ? (
            <>
              {" "}
              · image fingerprint <code>{signal.perceptualHash}</code>
            </>
          ) : null}
        </small>
      </Link>
    </li>
  );
}

function StatRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="toggle-row">
      <span>
        <strong>{label}</strong>
      </span>
      <span>{value}</span>
    </div>
  );
}

function percent(value: number | null) {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function matchedOf(counts: OutcomeCounts) {
  return `${counts.matched} of ${counts.total}`;
}
