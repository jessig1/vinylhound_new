"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  CancelScanResponseSchema,
  ConfirmScanResponseSchema,
  type LibraryList,
  parseResponse,
} from "@vinylhound/contracts";
import type { listScansForUser } from "@vinylhound/database";

import { createUuid } from "../../browser/uuid";
import { CoverArt } from "../cover-art";
import { scanStatusLabel } from "../scan-status";
import { Icon } from "../ui";

export type ScanActivitySummary = Awaited<
  ReturnType<typeof listScansForUser>
>["summaries"][number];

const CONFIRMABLE_STATUSES = new Set([
  "identified",
  "needs_review",
  "unresolved",
  "failed",
]);
// A scan can also sit in queued/processing far longer than expected (the
// outbox message never dispatched, the worker died mid-job, a dead-lettered
// job with no consumer) -- the background reap sweep eventually marks these
// failed, but until then the user has no way to free that active-scan quota
// slot without this. cancelScan already supports these two statuses; only
// this dashboard list was keeping the button terminal-only.
const ACTIVE_STATUSES = new Set(["queued", "processing"]);
const DISMISSIBLE_STATUSES = new Set([
  ...CONFIRMABLE_STATUSES,
  ...ACTIVE_STATUSES,
]);

export function ScanActivityRow({
  scan,
  variant = "dashboard",
  onDismissed,
}: {
  scan: ScanActivitySummary;
  /** "history" heads the page's own list and leaves details to the row link. */
  variant?: "dashboard" | "history";
  onDismissed?: () => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Saving finishes in the background (ADR-0028), so the server may not report
  // the list yet when the row refreshes. Remember it, or the buttons come back.
  const [savedTo, setSavedTo] = useState<LibraryList | null>(null);
  const confirmedList = scan.confirmedList ?? savedTo;
  const title = scan.topCandidate?.title ?? "Untitled scan";
  const markedWrong = Boolean(scan.suggestionWrong);
  const href = scan.confirmedLibraryItemId
    ? `/library/${scan.confirmedLibraryItemId}`
    : `/scans/${scan.scanId}`;
  const canDismiss = !confirmedList && DISMISSIBLE_STATUSES.has(scan.status);
  const canConfirm = !confirmedList && CONFIRMABLE_STATUSES.has(scan.status);
  const isActive = ACTIVE_STATUSES.has(scan.status);
  const Title = variant === "history" ? "h2" : "h3";
  const showDetailsLink = !!confirmedList && variant === "dashboard";
  const candidateToConfirm =
    canConfirm && !markedWrong ? scan.topCandidate : null;

  async function addToList(list: LibraryList) {
    if (!candidateToConfirm || pending) return;
    const candidate = candidateToConfirm;
    setPending(true);
    setError(null);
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
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(body.error?.message ?? "The match could not be saved.");
      }
      parseResponse(ConfirmScanResponseSchema, body);
      setSavedTo(list);
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The match could not be saved.",
      );
    } finally {
      setPending(false);
    }
  }

  async function dismiss() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/scans/${scan.scanId}/cancel`, {
        method: "POST",
        headers: { "idempotency-key": `dismiss-${createUuid()}` },
      });
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          body.error?.message ??
            (isActive
              ? "The scan could not be canceled."
              : "The scan could not be dismissed."),
        );
      }
      parseResponse(CancelScanResponseSchema, body);
      onDismissed?.();
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : isActive
            ? "The scan could not be canceled."
            : "The scan could not be dismissed.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="scan-activity-item" data-scan-id={scan.scanId}>
      <Link className="scan-row" href={href}>
        <CoverArt
          image={
            scan.thumbnailImageId
              ? { scanId: scan.scanId, imageId: scan.thumbnailImageId }
              : null
          }
          title={title}
          tone={toneFor(scan.scanId)}
        />
        <div className="scan-row__title">
          <Title>{title}</Title>
          <p>{scan.topCandidate?.artist ?? "No candidate yet"}</p>
        </div>
        <span
          className={`status ${markedWrong ? "status--error" : statusTone(scan.status)}`}
        >
          {markedWrong ? (
            <Icon name="info" size={14} />
          ) : scan.status === "identified" ? (
            <Icon name="check" size={14} />
          ) : (
            <Icon name="clock" size={14} />
          )}
          {scanStatusLabel(scan.status, {
            confirmed: !!confirmedList,
            suggestionWrong: scan.suggestionWrong,
          })}
        </span>
        <time dateTime={scan.createdAt} suppressHydrationWarning>
          {new Date(scan.createdAt).toLocaleDateString()}
        </time>
        <Icon name="chevronRight" size={18} />
      </Link>
      {confirmedList ? (
        <p className="scan-activity-item__confirmed" role="status">
          <Icon name="check" size={14} /> Added to your {confirmedList}
        </p>
      ) : null}
      {showDetailsLink || (markedWrong && !confirmedList) || canDismiss ? (
        <div
          aria-label={`Actions for ${title}`}
          className="scan-activity-item__actions"
          role="group"
        >
          {showDetailsLink ? (
            <Link className="text-button" href={href}>
              View details <Icon name="arrowRight" size={14} />
            </Link>
          ) : markedWrong ? (
            <Link className="text-button" href={href}>
              Review result <Icon name="arrowRight" size={14} />
            </Link>
          ) : null}
          {candidateToConfirm ? (
            <>
              <button
                className="text-button"
                disabled={pending}
                onClick={() => addToList("collection")}
                type="button"
              >
                <Icon name="collection" size={14} />
                {pending ? "Saving…" : <AddLabel list="collection" />}
              </button>
              <button
                className="text-button"
                disabled={pending}
                onClick={() => addToList("wishlist")}
                type="button"
              >
                <Icon name="heart" size={14} /> <AddLabel list="wishlist" />
              </button>
            </>
          ) : null}
          {canDismiss ? (
            <button
              className="text-button text-button--danger"
              disabled={pending}
              onClick={dismiss}
              type="button"
            >
              {pending
                ? isActive
                  ? "Canceling…"
                  : "Dismissing…"
                : isActive
                  ? "Cancel"
                  : "Dismiss"}
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Phones show only the list's name; the button is still named "Add to …". */
function AddLabel({ list }: { list: LibraryList }) {
  return (
    <span>
      <span className="scan-activity-item__add-to">Add to </span>
      <span className="scan-activity-item__list">{list}</span>
    </span>
  );
}

function statusTone(status: string) {
  if (status === "identified") return "status--success";
  if (status === "failed" || status === "canceled") return "status--error";
  return "status--review";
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
