"use client";

import { useState } from "react";

import {
  ScanActivityRow,
  type ScanActivitySummary,
} from "../dashboard/scan-activity-row";

/**
 * The scan history. A dismissed scan leaves the server's list at once, which
 * would slide the next scan's Dismiss button under the finger that just tapped,
 * so it stays in place, marked "Dismissed", until the page is next opened.
 */
export function ScanHistoryList({ scans }: { scans: ScanActivitySummary[] }) {
  const [dismissed, setDismissed] = useState<ScanActivitySummary[]>([]);
  const dismissedIds = new Set(dismissed.map((scan) => scan.scanId));
  const rows = [
    ...scans.filter((scan) => !dismissedIds.has(scan.scanId)),
    ...dismissed,
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return (
    <section className="scan-list scan-list--activity scan-list--page">
      {rows.map((scan) => (
        <ScanActivityRow
          key={scan.scanId}
          onDismissed={() =>
            setDismissed((current) => [
              ...current,
              { ...scan, status: "canceled" },
            ])
          }
          scan={scan}
          variant="history"
        />
      ))}
    </section>
  );
}
