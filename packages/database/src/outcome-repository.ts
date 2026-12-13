import { sql } from "drizzle-orm";

import type { CaptureMethodKey, ConfirmedScanSignal } from "@vinylhound/domain";

import type { ScanDatabase } from "./database.ts";

/**
 * Read model for ADR-0035's scan-accuracy views. Labels are derived from
 * existing confirmation, candidate, and attempt rows; nothing is written here.
 * Pass a `userId` for a person's own view. Omit it only for the operator
 * aggregate, whose caller must enforce the operator allowlist and must not
 * show per-user rows, titles, or hashes.
 */
export interface ConfirmedScanSignalRow extends ConfirmedScanSignal {
  scanId: string;
  userId: string;
  /** When the scan was confirmed, or else marked wrong. */
  labeledAt: Date;
  perceptualHash: string | null;
}

export interface ScanDispositionCounts {
  awaitingReview: number;
  dismissed: number;
  discardedBeforeAnalysis: number;
  failed: number;
  inProgress: number;
  users: number;
}

type SignalRecord = {
  scan_id: string;
  user_id: string;
  labeled_at: Date | string;
  marked_wrong: boolean;
  selected_rank: number | null;
  selected_artist: string | null;
  selected_title: string | null;
  saved_artist: string | null;
  saved_title: string | null;
  model: string | null;
  prompt_version: string | null;
  candidate_count: number | string | null;
  top_artist: string | null;
  top_title: string | null;
  top_confidence: number | string | null;
  capture_method: string | null;
  perceptual_hash: string | null;
};

const CAPTURE_METHODS = new Set([
  "camera_shutter",
  "camera_auto",
  "file_upload",
]);

export async function listConfirmedScanSignals(
  db: ScanDatabase,
  input: { userId?: string },
): Promise<ConfirmedScanSignalRow[]> {
  const userFilter = input.userId
    ? sql`and s.user_id = ${input.userId}`
    : sql``;
  // The identifying attempt is the selected candidate's attempt, or the
  // latest succeeded attempt for a manual entry. Its rank-1 candidate is
  // what the AI predicted; the first front image carries capture signals.
  const result = await db.execute<SignalRecord>(sql`
    select
      s.id as scan_id,
      s.user_id,
      coalesce(c.confirmed_at, s.marked_wrong_at) as labeled_at,
      s.marked_wrong_at is not null as marked_wrong,
      selected.rank as selected_rank,
      selected.artist as selected_artist,
      selected.title as selected_title,
      c.reviewed_release->>'artist' as saved_artist,
      c.reviewed_release->>'title' as saved_title,
      attempt.model,
      attempt.prompt_version,
      (
        select count(*) from scan_candidates k
        where k.scan_attempt_id = attempt.id
      ) as candidate_count,
      top.artist as top_artist,
      top.title as top_title,
      top.confidence as top_confidence,
      image.capture_method,
      image.perceptual_hash
    from scans s
    left join scan_confirmations c on c.scan_id = s.id
    left join scan_candidates selected on selected.id = c.selected_candidate_id
    left join lateral (
      select a.id, a.model, a.prompt_version
      from scan_attempts a
      where a.scan_id = s.id
        and a.status = 'succeeded'
        and (selected.scan_attempt_id is null or a.id = selected.scan_attempt_id)
      order by a.attempt_number desc
      limit 1
    ) attempt on true
    left join lateral (
      select k.artist, k.title, k.confidence
      from scan_candidates k
      where k.scan_attempt_id = attempt.id
      order by k.rank asc
      limit 1
    ) top on true
    left join lateral (
      select i.capture_method, i.perceptual_hash
      from image_assets i
      where i.scan_id = s.id and i.view_type = 'front'
      order by i.created_at asc
      limit 1
    ) image on true
    where (c.scan_id is not null or s.marked_wrong_at is not null)
    ${userFilter}
    order by labeled_at desc
  `);
  return result.rows.map((row) => ({
    scanId: row.scan_id,
    userId: row.user_id,
    labeledAt: new Date(row.labeled_at),
    markedWrong: row.marked_wrong,
    selectedRank: row.selected_rank === null ? null : Number(row.selected_rank),
    selectedArtist: row.selected_artist,
    selectedTitle: row.selected_title,
    candidateCount: Number(row.candidate_count ?? 0),
    topArtist: row.top_artist,
    topTitle: row.top_title,
    topConfidence:
      row.top_confidence === null ? null : Number(row.top_confidence),
    savedArtist: row.saved_artist,
    savedTitle: row.saved_title,
    captureMethod: CAPTURE_METHODS.has(row.capture_method ?? "")
      ? (row.capture_method as CaptureMethodKey)
      : "unknown",
    model: row.model,
    promptVersion: row.prompt_version,
    perceptualHash: row.perceptual_hash,
  }));
}

export async function countScanDispositions(
  db: ScanDatabase,
  input: { userId?: string },
): Promise<ScanDispositionCounts> {
  const userFilter = input.userId
    ? sql`where s.user_id = ${input.userId}`
    : sql``;
  const result = await db.execute<Record<string, number | string>>(sql`
    select
      count(*) filter (
        where s.status in ('identified', 'needs_review', 'unresolved')
          and c.scan_id is null and s.marked_wrong_at is null
      ) as awaiting_review,
      count(*) filter (
        where s.status = 'canceled' and s.marked_wrong_at is null
          and exists (
          select 1 from scan_attempts a where a.scan_id = s.id
        )
      ) as dismissed,
      count(*) filter (
        where s.status = 'canceled' and not exists (
          select 1 from scan_attempts a where a.scan_id = s.id
        )
      ) as discarded_before_analysis,
      count(*) filter (where s.status = 'failed') as failed,
      count(*) filter (
        where s.status in ('awaiting_upload', 'queued', 'processing')
      ) as in_progress,
      count(distinct s.user_id) as users
    from scans s
    left join scan_confirmations c on c.scan_id = s.id
    ${userFilter}
  `);
  const row = result.rows[0] ?? {};
  return {
    awaitingReview: Number(row.awaiting_review ?? 0),
    dismissed: Number(row.dismissed ?? 0),
    discardedBeforeAnalysis: Number(row.discarded_before_analysis ?? 0),
    failed: Number(row.failed ?? 0),
    inProgress: Number(row.in_progress ?? 0),
    users: Number(row.users ?? 0),
  };
}
