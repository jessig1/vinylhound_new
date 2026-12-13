/**
 * Identification outcome labels derived from a confirmed scan (ADR-0035).
 * They compare artist/title only: a cover identifies a release concept, never
 * a pressing, so choosing a different pressing of the same album is a match.
 */
export type ScanOutcomeLabel =
  | "matched"
  | "near_miss"
  | "corrected"
  | "missed"
  | "marked_wrong"
  | "no_candidates";

export const SCAN_OUTCOME_LABELS: readonly ScanOutcomeLabel[] = [
  "matched",
  "near_miss",
  "corrected",
  "missed",
  "marked_wrong",
  "no_candidates",
];

export type CaptureMethodKey =
  "camera_shutter" | "camera_auto" | "file_upload" | "unknown";

export interface ConfirmedScanSignal {
  /** Rank of the AI candidate the user kept selected; null for manual entry. */
  selectedRank: number | null;
  selectedArtist: string | null;
  selectedTitle: string | null;
  /** Number of candidates the identifying attempt returned. */
  candidateCount: number;
  /** The AI's rank-1 suggestion, for showing what it predicted. */
  topArtist: string | null;
  topTitle: string | null;
  topConfidence: number | null;
  /** Null when the scan was marked wrong and nothing has been saved. */
  savedArtist: string | null;
  savedTitle: string | null;
  /** The user's explicit "Wrong album" mark. */
  markedWrong: boolean;
  captureMethod: CaptureMethodKey;
  model: string | null;
  promptVersion: string | null;
}

/**
 * Comparison form of an artist or title: compatibility-decomposed, without
 * diacritics, lowercase, "&" read as "and", punctuation removed, whitespace
 * collapsed, and a leading "the" dropped. Cosmetic edits therefore still
 * count as a match.
 */
export function normalizeReleaseName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the\s+/, "")
    .replace(/\s+/g, " ");
}

function sameName(left: string | null, right: string | null) {
  return (
    left !== null &&
    right !== null &&
    normalizeReleaseName(left) === normalizeReleaseName(right)
  );
}

export function classifyScanOutcome(
  signal: Pick<
    ConfirmedScanSignal,
    | "selectedRank"
    | "selectedArtist"
    | "selectedTitle"
    | "candidateCount"
    | "savedArtist"
    | "savedTitle"
    | "markedWrong"
  >,
): ScanOutcomeLabel {
  // Marked wrong with nothing saved yet: a miss with no known answer.
  if (signal.savedArtist === null) return "marked_wrong";
  const derived = deriveFromConfirmation(signal);
  // A saved correction already says what was wrong and what is right; the
  // mark only overrides labels that would otherwise count as correct.
  return signal.markedWrong && derived !== "corrected" && derived !== "missed"
    ? "marked_wrong"
    : derived;
}

function deriveFromConfirmation(
  signal: Parameters<typeof classifyScanOutcome>[0],
): ScanOutcomeLabel {
  if (signal.selectedRank === null)
    return signal.candidateCount > 0 ? "missed" : "no_candidates";
  const unchanged =
    sameName(signal.selectedArtist, signal.savedArtist) &&
    sameName(signal.selectedTitle, signal.savedTitle);
  if (!unchanged) return "corrected";
  return signal.selectedRank === 1 ? "matched" : "near_miss";
}

export type OutcomeCounts = Record<ScanOutcomeLabel, number> & {
  total: number;
};

export interface ScanOutcomeSummary {
  overall: OutcomeCounts;
  /** Share of labeled scans whose rank-1 suggestion was right; null if none. */
  topOneRate: number | null;
  /** Share whose right answer was among the top three suggestions. */
  topThreeRate: number | null;
  byCaptureMethod: Array<{ key: CaptureMethodKey; counts: OutcomeCounts }>;
  byModel: Array<{ key: string; counts: OutcomeCounts }>;
  averageConfidence: { matched: number | null; notMatched: number | null };
}

function emptyCounts(): OutcomeCounts {
  return {
    matched: 0,
    near_miss: 0,
    corrected: 0,
    missed: 0,
    marked_wrong: 0,
    no_candidates: 0,
    total: 0,
  };
}

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

export function summarizeScanOutcomes(
  signals: readonly ConfirmedScanSignal[],
): ScanOutcomeSummary {
  const overall = emptyCounts();
  const byCapture = new Map<CaptureMethodKey, OutcomeCounts>();
  const byModel = new Map<string, OutcomeCounts>();
  const matchedConfidence: number[] = [];
  const otherConfidence: number[] = [];
  for (const signal of signals) {
    const label = classifyScanOutcome(signal);
    const modelKey =
      signal.model && signal.promptVersion
        ? `${signal.model} · ${signal.promptVersion}`
        : "unknown";
    for (const counts of [
      overall,
      byCapture.get(signal.captureMethod) ??
        byCapture
          .set(signal.captureMethod, emptyCounts())
          .get(signal.captureMethod)!,
      byModel.get(modelKey) ??
        byModel.set(modelKey, emptyCounts()).get(modelKey)!,
    ]) {
      counts[label] += 1;
      counts.total += 1;
    }
    if (signal.topConfidence !== null)
      (label === "matched" ? matchedConfidence : otherConfidence).push(
        signal.topConfidence,
      );
  }
  const sorted = <K>(map: Map<K, OutcomeCounts>) =>
    [...map]
      .map(([key, counts]) => ({ key, counts }))
      .sort((left, right) => right.counts.total - left.counts.total);
  return {
    overall,
    topOneRate: overall.total ? overall.matched / overall.total : null,
    topThreeRate: overall.total
      ? (overall.matched + overall.near_miss) / overall.total
      : null,
    byCaptureMethod: sorted(byCapture),
    byModel: sorted(byModel),
    averageConfidence: {
      matched: average(matchedConfidence),
      notMatched: average(otherConfidence),
    },
  };
}
