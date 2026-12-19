"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";

import {
  CancelScanResponseSchema,
  ConfirmScanResponseSchema,
  GetBatchResponseSchema,
  parseResponse,
  RetryScanResponseSchema,
  type BatchScanSummary,
  type GetBatchResponse,
  type LibraryList,
} from "@vinylhound/contracts";

import { createUuid } from "../../../../browser/uuid";
import { CoverArt } from "../../../cover-art";
import { setSuggestionWrong } from "../../../scan-feedback";
import { scanStatusLabel } from "../../../scan-status";
import { Icon } from "../../../ui";

const ACTIVE_STATUSES = new Set(["awaiting_upload", "queued", "processing"]);
const RETRYABLE_STATUSES = new Set(["failed", "unresolved"]);

export default function BatchProgressPage() {
  const { batchId } = useParams<{ batchId: string }>();
  const failedToStartCount = Number(useSearchParams().get("failed") ?? 0);
  const [batch, setBatch] = useState<GetBatchResponse | null>(null);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [pendingItems, setPendingItems] = useState<Record<string, boolean>>({});
  const [wrongItems, setWrongItems] = useState<Record<string, boolean>>({});
  const [confirmedItems, setConfirmedItems] = useState<
    Record<string, LibraryList>
  >({});
  const [pollVersion, setPollVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const response = await fetch(`/api/v1/batches/${batchId}`, {
          cache: "no-store",
        });
        const body = (await response.json()) as {
          error?: { message?: string };
        };
        if (!response.ok) {
          throw new Error(
            body.error?.message ?? "The batch could not be loaded.",
          );
        }
        const nextBatch = parseResponse(GetBatchResponseSchema, body);
        if (cancelled) return;
        setBatch(nextBatch);
        setLoadingError(null);
        if (nextBatch.scans.some((scan) => ACTIVE_STATUSES.has(scan.status))) {
          timer = setTimeout(poll, 2_000);
        }
      } catch (caught) {
        if (cancelled) return;
        setLoadingError(
          caught instanceof Error
            ? caught.message
            : "The batch could not be loaded.",
        );
        timer = setTimeout(poll, 4_000);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [batchId, pollVersion]);

  async function cancelItem(scanId: string) {
    if (pendingItems[scanId]) return;
    setPendingItems((current) => ({ ...current, [scanId]: true }));
    setItemErrors((current) => ({ ...current, [scanId]: "" }));
    try {
      const response = await fetch(`/api/v1/scans/${scanId}/cancel`, {
        method: "POST",
        headers: { "idempotency-key": `cancel-${createUuid()}` },
      });
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "The scan could not be canceled.",
        );
      }
      parseResponse(CancelScanResponseSchema, body);
      setBatch((current) => updateScanStatus(current, scanId, "canceled"));
    } catch (caught) {
      setItemErrors((current) => ({
        ...current,
        [scanId]:
          caught instanceof Error
            ? caught.message
            : "The scan could not be canceled.",
      }));
    } finally {
      setPendingItems((current) => ({ ...current, [scanId]: false }));
    }
  }

  async function retryItem(scanId: string) {
    if (pendingItems[scanId]) return;
    setPendingItems((current) => ({ ...current, [scanId]: true }));
    setItemErrors((current) => ({ ...current, [scanId]: "" }));
    try {
      const response = await fetch(`/api/v1/scans/${scanId}/retry`, {
        method: "POST",
        headers: { "idempotency-key": `retry-${createUuid()}` },
      });
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "The retry could not be started.",
        );
      }
      parseResponse(RetryScanResponseSchema, body);
      setBatch((current) => updateScanStatus(current, scanId, "queued"));
      setPollVersion((current) => current + 1);
    } catch (caught) {
      setItemErrors((current) => ({
        ...current,
        [scanId]:
          caught instanceof Error
            ? caught.message
            : "The retry could not be started.",
      }));
    } finally {
      setPendingItems((current) => ({ ...current, [scanId]: false }));
    }
  }

  async function markSuggestion(scanId: string, suggestionWrong: boolean) {
    setPendingItems((current) => ({ ...current, [scanId]: true }));
    setItemErrors((current) => ({ ...current, [scanId]: "" }));
    try {
      const marked = await setSuggestionWrong(scanId, suggestionWrong);
      setWrongItems((current) => ({ ...current, [scanId]: marked }));
    } catch (caught) {
      setItemErrors((current) => ({
        ...current,
        [scanId]:
          caught instanceof Error ? caught.message : "That could not be saved.",
      }));
    } finally {
      setPendingItems((current) => ({ ...current, [scanId]: false }));
    }
  }

  async function confirmItem(scan: BatchScanSummary, list: LibraryList) {
    if (!scan.topCandidate || pendingItems[scan.scanId]) return;
    const candidate = scan.topCandidate;
    setPendingItems((current) => ({ ...current, [scan.scanId]: true }));
    setItemErrors((current) => ({ ...current, [scan.scanId]: "" }));
    try {
      const response = await fetch(`/api/v1/scans/${scan.scanId}/confirm`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `confirm-${createUuid()}`,
        },
        body: JSON.stringify({
          selectedCandidateId: candidate.id,
          artist: candidate.artist,
          title: candidate.title,
          releaseYear: candidate.releaseYear,
          label: candidate.label,
          catalogNumber: candidate.catalogNumber,
          barcode: candidate.barcode,
          list,
          notes: null,
        }),
      });
      const body = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(body.error?.message ?? "The match could not be saved.");
      }
      parseResponse(ConfirmScanResponseSchema, body);
      setConfirmedItems((current) => ({ ...current, [scan.scanId]: list }));
    } catch (caught) {
      setItemErrors((current) => ({
        ...current,
        [scan.scanId]:
          caught instanceof Error
            ? caught.message
            : "The match could not be saved.",
      }));
    } finally {
      setPendingItems((current) => ({ ...current, [scan.scanId]: false }));
    }
  }

  if (!batch && !loadingError) {
    return (
      <main className="content-page scan-result-page">
        <section className="scan-state-card" aria-live="polite">
          <span className="scan-spinner" />
          <h1>Loading batch…</h1>
        </section>
      </main>
    );
  }
  if (!batch && loadingError) {
    return (
      <main className="content-page scan-result-page">
        <section className="scan-state-card">
          <span className="upload-card__icon">
            <Icon name="info" size={26} />
          </span>
          <h1>We couldn&apos;t load this batch.</h1>
          <p>{loadingError}</p>
          <Link className="primary-button" href="/scans">
            Back to scan history
          </Link>
        </section>
      </main>
    );
  }
  if (!batch) return null;

  if (batch.scans.length === 0) {
    return (
      <main className="content-page library-page">
        <header className="page-heading">
          <div>
            <p className="section-kicker">Batch scan</p>
            <h1>This batch has no records.</h1>
          </div>
        </header>
        <section className="library-empty">
          <span className="upload-card__icon">
            <Icon name="camera" size={27} />
          </span>
          <h2>Nothing to review here.</h2>
          <p>Every photo in this batch was canceled or never uploaded.</p>
          <Link className="primary-button" href="/scan">
            <Icon name="camera" size={18} /> Start a new scan
          </Link>
        </section>
      </main>
    );
  }

  const activeCount = batch.scans.filter((scan) =>
    ACTIVE_STATUSES.has(scan.status),
  ).length;

  return (
    <main className="content-page scan-page">
      <header className="page-heading">
        <div>
          <p className="section-kicker">Batch scan</p>
          <h1>
            {batch.scans.length}{" "}
            {batch.scans.length === 1 ? "record" : "records"}
          </h1>
          <p>
            {activeCount > 0
              ? `${activeCount} still processing. You can leave this page and return from the same link.`
              : "All records in this batch have finished."}
          </p>
        </div>
      </header>

      {failedToStartCount > 0 ? (
        <p className="form-error" role="alert">
          {failedToStartCount} {failedToStartCount === 1 ? "photo" : "photos"}{" "}
          could not be uploaded and {failedToStartCount === 1 ? "is" : "are"}{" "}
          not shown below. Go back to <Link href="/scan">start a new scan</Link>{" "}
          for the missing record{failedToStartCount === 1 ? "" : "s"}.
        </p>
      ) : null}

      {batch.cost.attemptCount > 0 ? (
        <p className="section-kicker">
          {formatCost(batch.cost.estimatedCostUsd)} estimated ·{" "}
          {batch.cost.totalTokens.toLocaleString()} tokens across{" "}
          {batch.cost.attemptCount}{" "}
          {batch.cost.attemptCount === 1 ? "attempt" : "attempts"}
        </p>
      ) : null}

      <section className="batch-scan-grid" aria-label="Scanned records">
        {batch.scans.map((scan) => (
          <BatchItemCard
            confirmedList={
              confirmedItems[scan.scanId] ?? scan.confirmedList ?? undefined
            }
            suggestionWrong={
              wrongItems[scan.scanId] ?? scan.suggestionWrong ?? false
            }
            onMarkWrong={(wrong) => markSuggestion(scan.scanId, wrong)}
            error={itemErrors[scan.scanId]}
            key={scan.scanId}
            onCancel={() => cancelItem(scan.scanId)}
            onConfirm={(list) => confirmItem(scan, list)}
            onRetry={() => retryItem(scan.scanId)}
            pending={pendingItems[scan.scanId] ?? false}
            scan={scan}
          />
        ))}
      </section>
    </main>
  );
}

function BatchItemCard({
  scan,
  pending,
  confirmedList,
  suggestionWrong,
  onMarkWrong,
  error,
  onCancel,
  onConfirm,
  onRetry,
}: {
  scan: BatchScanSummary;
  pending: boolean;
  confirmedList?: LibraryList;
  suggestionWrong: boolean;
  onMarkWrong: (wrong: boolean) => void;
  error?: string;
  onCancel: () => void;
  onConfirm: (list: LibraryList) => void;
  onRetry: () => void;
}) {
  const canCancel = ACTIVE_STATUSES.has(scan.status);
  const canRetry = RETRYABLE_STATUSES.has(scan.status);
  const canConfirm =
    (scan.status === "identified" || scan.status === "needs_review") &&
    scan.topCandidate &&
    !confirmedList &&
    !suggestionWrong;
  const canMark =
    !!scan.topCandidate &&
    (scan.status === "identified" || scan.status === "needs_review");
  const title = scan.topCandidate?.title ?? "Untitled scan";

  return (
    <article className="batch-scan-card" data-scan-id={scan.scanId}>
      <CoverArt
        image={
          scan.thumbnailImageId
            ? { scanId: scan.scanId, imageId: scan.thumbnailImageId }
            : null
        }
        title={title}
        tone={toneFor(scan.scanId)}
      />
      <div className="batch-scan-card__body">
        <div className="batch-scan-card__heading">
          <span className={`status ${statusTone(scan.status)}`}>
            {scanStatusLabel(scan.status, {
              confirmed: !!confirmedList,
              suggestionWrong,
            })}
          </span>
          {scan.topCandidate ? (
            <div className="batch-scan-card__identity">
              <h2>{title}</h2>
              <small>{scan.topCandidate.artist}</small>
              <CandidateFacts candidate={scan.topCandidate} />
            </div>
          ) : (
            <p className="batch-scan-card__waiting">Finding album details…</p>
          )}
        </div>
        {confirmedList ? (
          <p className="batch-scan-card__confirmed" role="status">
            <Icon name="check" size={16} /> Added to your {confirmedList}
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="batch-scan-card__actions">
          {canConfirm ? (
            <>
              <button
                className="primary-button"
                disabled={pending}
                onClick={() => onConfirm("collection")}
                type="button"
              >
                <Icon name="collection" size={16} />
                {pending ? "Saving…" : "Add to collection"}
              </button>
              <button
                className="secondary-button"
                disabled={pending}
                onClick={() => onConfirm("wishlist")}
                type="button"
              >
                <Icon name="heart" size={16} /> Add to wishlist
              </button>
            </>
          ) : null}
          {canMark && !suggestionWrong ? (
            <button
              className="text-button batch-scan-card__mismatch"
              disabled={pending}
              onClick={() => onMarkWrong(true)}
              type="button"
            >
              Wrong album
            </button>
          ) : null}
          {suggestionWrong ? (
            <div className="batch-scan-card__mismatch-actions">
              {confirmedList ? null : (
                <>
                  <Link className="secondary-button" href="/scan">
                    Scan again
                  </Link>
                  <Link
                    className="secondary-button"
                    href={`/scans/${scan.scanId}?manual=1`}
                  >
                    Enter the right album
                  </Link>
                </>
              )}
              <button
                className="text-button"
                disabled={pending}
                onClick={() => onMarkWrong(false)}
                type="button"
              >
                Undo wrong mark
              </button>
            </div>
          ) : null}
          {confirmedList || (!canConfirm && !suggestionWrong) ? (
            <Link className="text-button" href={`/scans/${scan.scanId}`}>
              View details
            </Link>
          ) : null}
          {canCancel ? (
            <button
              className="text-button"
              disabled={pending}
              onClick={onCancel}
              type="button"
            >
              {pending ? "Canceling…" : "Cancel"}
            </button>
          ) : null}
          {canRetry ? (
            <button
              className="text-button"
              disabled={pending}
              onClick={onRetry}
              type="button"
            >
              {pending ? "Retrying…" : "Retry"}
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function CandidateFacts({
  candidate,
}: {
  candidate: NonNullable<BatchScanSummary["topCandidate"]>;
}) {
  const facts = [
    candidate.releaseYear ? `Released ${candidate.releaseYear}` : null,
    candidate.label,
    candidate.catalogNumber ? `Cat. ${candidate.catalogNumber}` : null,
  ].filter((fact): fact is string => Boolean(fact));

  if (!facts.length) return null;
  return (
    <p className="batch-scan-card__facts" aria-label="Potential match details">
      {facts.join(" · ")}
    </p>
  );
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

function formatCost(estimatedCostUsd: number | null) {
  if (estimatedCostUsd === null) return "Cost unavailable";
  if (estimatedCostUsd < 0.01) return "<$0.01";
  return `$${estimatedCostUsd.toFixed(2)}`;
}

function statusTone(status: BatchScanSummary["status"]) {
  if (status === "identified") return "status--success";
  if (status === "failed" || status === "canceled") return "status--error";
  return "status--review";
}

function updateScanStatus(
  batch: GetBatchResponse | null,
  scanId: string,
  status: BatchScanSummary["status"],
): GetBatchResponse | null {
  if (!batch) return batch;
  return {
    ...batch,
    scans: batch.scans.map((scan) =>
      scan.scanId === scanId ? { ...scan, status } : scan,
    ),
  };
}
