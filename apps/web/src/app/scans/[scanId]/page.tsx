"use client";

import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";

import {
  CancelScanResponseSchema,
  ConfirmScanRequestSchema,
  ConfirmScanResponseSchema,
  GetScanResponseSchema,
  parseResponse,
  RetryScanResponseSchema,
  SearchCatalogReleasesResponseSchema,
  type CatalogReference,
  type CatalogReleaseCandidate,
  type DiscoveryAlbum,
  type GetScanResponse,
  type ScanCandidateResult,
} from "@vinylhound/contracts";

import { createUuid } from "../../../browser/uuid";
import { Icon } from "../../ui";
import { setSuggestionWrong } from "../../scan-feedback";
import {
  DiscoveryUnavailableError,
  fetchDiscoveryAlbum,
  searchDiscovery,
} from "../../discover/discovery-client";

type Draft = {
  artist: string;
  title: string;
  releaseYear: string;
  label: string;
  catalogNumber: string;
  barcode: string;
  releaseDate: string;
  country: string;
  format: string;
  packaging: string;
  releaseStatus: string;
  list: "collection" | "wishlist";
  notes: string;
  mediaCondition: string;
  sleeveCondition: string;
  location: string;
  copyNotes: string;
  acquiredAt: string;
};

const emptyDraft: Draft = {
  artist: "",
  title: "",
  releaseYear: "",
  label: "",
  catalogNumber: "",
  barcode: "",
  releaseDate: "",
  country: "",
  format: "",
  packaging: "",
  releaseStatus: "",
  list: "collection",
  notes: "",
  mediaCondition: "",
  sleeveCondition: "",
  location: "",
  copyNotes: "",
  acquiredAt: "",
};

// P4.2 Task 4: how long a confirmation may sit `pending` before the UI
// offers a manual retry. A UX choice, not a formal SLA -- Task 5 owns
// setting the pipeline's actual confirmation-to-library latency target.
const CONFIRMATION_STALE_AFTER_MS = 20_000;

// Debounce Spotify lookups so every keystroke doesn't fire a request, and
// skip single-character queries that are too broad to be useful.
const DISCOVERY_SEARCH_DEBOUNCE_MS = 350;
const DISCOVERY_SEARCH_MIN_LENGTH = 2;

export default function ScanResultPage() {
  const { scanId } = useParams<{ scanId: string }>();
  const router = useRouter();
  const startManually = useSearchParams().get("manual") === "1";
  const confirmationKey = useRef(`confirm-${createUuid()}`);
  const draftInitialized = useRef(false);
  const loadedAlreadyCompleted = useRef<boolean | null>(null);
  const artistInput = useRef<HTMLInputElement>(null);
  const successHeading = useRef<HTMLHeadingElement>(null);
  const [scan, setScan] = useState<GetScanResponse | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<
    string | null | undefined
  >(undefined);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [catalogReference, setCatalogReference] =
    useState<CatalogReference | null>(null);
  const [catalogResults, setCatalogResults] = useState<
    CatalogReleaseCandidate[]
  >([]);
  const [catalogPending, setCatalogPending] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogSearched, setCatalogSearched] = useState(false);
  const [discoveryQuery, setDiscoveryQuery] = useState("");
  const [discoveryResults, setDiscoveryResults] = useState<DiscoveryAlbum[]>(
    [],
  );
  const [discoveryPending, setDiscoveryPending] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoverySearched, setDiscoverySearched] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);
  const [pollVersion, setPollVersion] = useState(0);
  // P4.2 Task 3: a pending confirmation also has confirmedAt set (the
  // moment the user submitted it), so success-focus must wait for the
  // completion projection, not just a confirmation existing.
  const completedAt =
    scan?.confirmation?.status === "completed"
      ? scan.confirmation.confirmedAt
      : undefined;

  useEffect(() => {
    if (completedAt) successHeading.current?.focus();
  }, [completedAt]);

  useEffect(() => {
    if (scan?.status === "canceled") router.replace("/scans");
  }, [router, scan?.status]);

  useEffect(() => {
    if (
      loadedAlreadyCompleted.current &&
      scan?.confirmation?.status === "completed" &&
      scan.confirmation.libraryItem
    ) {
      router.replace(`/library/${scan.confirmation.libraryItem.id}`);
    }
  }, [router, scan]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const response = await fetch(`/api/v1/scans/${scanId}`, {
          cache: "no-store",
        });
        const body = (await response.json()) as {
          error?: { message?: string };
        };
        if (!response.ok) {
          throw new Error(
            body.error?.message ?? "The scan could not be loaded.",
          );
        }
        const nextScan = parseResponse(GetScanResponseSchema, body);
        if (cancelled) return;
        if (loadedAlreadyCompleted.current === null) {
          loadedAlreadyCompleted.current =
            nextScan.confirmation?.status === "completed";
        }
        setScan(nextScan);
        setLoadingError(null);
        if (
          !draftInitialized.current &&
          nextScan.status !== "queued" &&
          nextScan.status !== "processing"
        ) {
          const first = nextScan.candidates[0];
          setDraft(
            startManually
              ? emptyDraft
              : first
                ? draftFromCandidate(first)
                : emptyDraft,
          );
          setSelectedCandidateId(
            startManually || nextScan.suggestionWrong
              ? null
              : (first?.id ?? null),
          );
          draftInitialized.current = true;
        }
        if (
          nextScan.status === "queued" ||
          nextScan.status === "processing" ||
          // P4.2 Task 3: keep polling until the completion projection lands
          // -- the UI must never report a completed save before it arrives.
          nextScan.confirmation?.status === "pending"
        ) {
          timer = setTimeout(poll, 2_000);
        }
      } catch (caught) {
        if (cancelled) return;
        setLoadingError(
          caught instanceof Error
            ? caught.message
            : "The scan could not be loaded.",
        );
        timer = setTimeout(poll, 4_000);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [scanId, pollVersion, startManually]);

  useEffect(() => {
    if (startManually && draftInitialized.current) {
      artistInput.current?.focus();
    }
  }, [startManually, scan?.status]);

  useEffect(() => {
    const query = discoveryQuery.trim();
    if (query.length < DISCOVERY_SEARCH_MIN_LENGTH) {
      setDiscoveryPending(false);
      setDiscoverySearched(false);
      setDiscoveryResults([]);
      setDiscoveryError(null);
      return;
    }
    let cancelled = false;
    setDiscoveryPending(true);
    setDiscoveryError(null);
    const timer = setTimeout(() => {
      void searchDiscovery(query, { type: "album" })
        .then((results) => {
          if (cancelled) return;
          setDiscoveryResults(results.albums);
          setDiscoverySearched(true);
          setDiscoveryOpen(true);
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          setDiscoveryResults([]);
          setDiscoverySearched(true);
          setDiscoveryError(
            caught instanceof DiscoveryUnavailableError
              ? caught.message
              : caught instanceof Error
                ? caught.message
                : "Spotify search failed.",
          );
        })
        .finally(() => {
          if (!cancelled) setDiscoveryPending(false);
        });
    }, DISCOVERY_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [discoveryQuery]);

  function selectCandidate(candidate: ScanCandidateResult) {
    setSelectedCandidateId(candidate.id);
    setDraft((current) => ({
      ...draftFromCandidate(candidate),
      list: current.list,
      notes: current.notes,
    }));
    setSubmitError(null);
    setCatalogReference(null);
    setCatalogResults([]);
    setCatalogSearched(false);
    setDiscoveryQuery("");
    setDiscoveryResults([]);
    setDiscoverySearched(false);
    setDiscoveryError(null);
    setDiscoveryOpen(false);
  }

  async function markSuggestion(suggestionWrong: boolean) {
    setMarkError(null);
    try {
      const marked = await setSuggestionWrong(scanId, suggestionWrong);
      setScan((current) =>
        current ? { ...current, suggestionWrong: marked } : current,
      );
      // Never leave the rejected suggestion one click away from being saved.
      if (marked && !scan?.confirmation) enterManually();
    } catch (caught) {
      setMarkError(
        caught instanceof Error ? caught.message : "That could not be saved.",
      );
    }
  }

  function enterManually() {
    setSelectedCandidateId(null);
    setDraft((current) => ({
      ...emptyDraft,
      list: current.list,
      notes: current.notes,
    }));
    setSubmitError(null);
    setCatalogReference(null);
    setCatalogResults([]);
    setCatalogSearched(false);
    setDiscoveryQuery("");
    setDiscoveryResults([]);
    setDiscoverySearched(false);
    setDiscoveryError(null);
    setDiscoveryOpen(false);
    artistInput.current?.focus();
  }

  function editDraft(patch: Partial<Draft>, preserveCatalog = false) {
    setDraft((current) => ({ ...current, ...patch }));
    if (!preserveCatalog) setCatalogReference(null);
  }

  async function searchCatalog() {
    if (!draft.artist.trim() || !draft.title.trim() || catalogPending) return;
    setCatalogPending(true);
    setCatalogSearched(false);
    setCatalogResults([]);
    setCatalogError(null);
    try {
      const query = new URLSearchParams({
        artist: draft.artist,
        title: draft.title,
      });
      const response = await fetch(`/api/v1/catalog/releases?${query}`, {
        cache: "no-store",
      });
      const body = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(body.error?.message ?? "Catalog search failed.");
      }
      setCatalogResults(
        parseResponse(SearchCatalogReleasesResponseSchema, body).results,
      );
      setCatalogSearched(true);
    } catch (caught) {
      setCatalogError(
        caught instanceof Error ? caught.message : "Catalog search failed.",
      );
    } finally {
      setCatalogPending(false);
    }
  }

  async function selectDiscoveryAlbum(album: DiscoveryAlbum) {
    setDiscoveryOpen(false);
    setDiscoveryError(null);
    editDraft(
      {
        artist: album.artist,
        title: album.title,
        releaseYear: album.releaseYear?.toString() ?? "",
        releaseDate: album.releaseDate ?? "",
        format: album.albumType === "album" ? "" : album.albumType,
      },
      true,
    );
    setCatalogReference({
      provider: "spotify",
      releaseGroupId: album.id,
      releaseId: null,
      sourceUrl: album.externalUrl,
      fetchedAt: new Date().toISOString(),
    });
    // Spotify's search result omits label/barcode; the album's own page
    // carries them, so fetch it to fill in the rest of the details.
    try {
      const detail = await fetchDiscoveryAlbum(album.id);
      editDraft(
        {
          label: detail.label ?? "",
          barcode: detail.barcode ?? "",
        },
        true,
      );
    } catch {
      // The core match (artist/title/year) is already filled in; missing
      // label/barcode is not worth surfacing as an error here.
    }
  }

  function selectCatalogRelease(candidate: CatalogReleaseCandidate) {
    const firstLabel = candidate.labels[0];
    editDraft(
      {
        artist: candidate.artist,
        title: candidate.title,
        releaseYear: candidate.releaseDate?.slice(0, 4) ?? "",
        releaseDate: candidate.releaseDate ?? "",
        country: candidate.country ?? "",
        label: firstLabel?.name ?? "",
        catalogNumber: firstLabel?.catalogNumber ?? "",
        barcode: candidate.barcode ?? "",
        format: candidate.formats.join(", "),
        packaging: candidate.packaging ?? "",
        releaseStatus: candidate.status ?? "",
      },
      true,
    );
    setCatalogReference(candidate.reference);
    setCatalogError(null);
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scan || submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const confirmation = ConfirmScanRequestSchema.parse({
        selectedCandidateId: selectedCandidateId ?? null,
        artist: draft.artist,
        title: draft.title,
        releaseYear: draft.releaseYear ? Number(draft.releaseYear) : null,
        label: optional(draft.label),
        catalogNumber: optional(draft.catalogNumber),
        barcode: optional(draft.barcode),
        releaseDate: optional(draft.releaseDate),
        country: optional(draft.country),
        format: optional(draft.format),
        packaging: optional(draft.packaging),
        releaseStatus: optional(draft.releaseStatus),
        catalogReference,
        list: draft.list,
        notes: optional(draft.notes),
        copy:
          draft.list === "collection"
            ? {
                mediaCondition: optional(draft.mediaCondition),
                sleeveCondition: optional(draft.sleeveCondition),
                location: optional(draft.location),
                notes: optional(draft.copyNotes),
                acquiredAt: optional(draft.acquiredAt),
              }
            : null,
      });
      const response = await fetch(`/api/v1/scans/${scan.scanId}/confirm`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": confirmationKey.current,
        },
        body: JSON.stringify(confirmation),
      });
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "The confirmation could not be saved.",
        );
      }
      const saved = parseResponse(ConfirmScanResponseSchema, body);
      setScan({
        ...scan,
        confirmation: {
          selectedCandidateId: saved.selectedCandidateId,
          release: saved.release,
          libraryItem: saved.libraryItem,
          status: saved.status,
          confirmedAt: saved.confirmedAt,
          completedAt: saved.completedAt,
        },
      });
      // P4.2 Task 3: the response no longer carries the finished library
      // reference synchronously -- restart the poll loop (already used by
      // `retry()`) so it keeps checking until the projection completes.
      setPollVersion((current) => current + 1);
    } catch (caught) {
      setSubmitError(
        caught instanceof Error
          ? caught.message
          : "The confirmation could not be saved.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function retry() {
    if (!scan || actionPending) return;
    setActionError(null);
    setActionPending(true);
    try {
      const response = await fetch(`/api/v1/scans/${scan.scanId}/retry`, {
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
      draftInitialized.current = false;
      setScan({ ...scan, status: "queued", attempt: null, candidates: [] });
      setPollVersion((current) => current + 1);
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "The retry could not be started.",
      );
    } finally {
      setActionPending(false);
    }
  }

  async function cancel() {
    if (!scan || actionPending) return;
    setActionError(null);
    setActionPending(true);
    try {
      const response = await fetch(`/api/v1/scans/${scan.scanId}/cancel`, {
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
      setScan({ ...scan, status: "canceled" });
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "The scan could not be canceled.",
      );
    } finally {
      setActionPending(false);
    }
  }

  // P4.2 Task 4 (ADR-0028 amendment): a confirmation stuck `pending` past a
  // UX threshold gets a manual retry, safe to click any number of times --
  // `reconcileScanConfirmation` (the endpoint this calls) is fully
  // idempotent, so retrying while the background pipeline is still quietly
  // working never duplicates anything.
  async function retryConfirmation() {
    if (!scan || actionPending) return;
    setActionError(null);
    setActionPending(true);
    try {
      const response = await fetch(
        `/api/v1/scans/${scan.scanId}/confirm/retry`,
        {
          method: "POST",
          headers: {
            "idempotency-key": `confirm-retry-${createUuid()}`,
          },
        },
      );
      const body = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "The confirmation could not be retried.",
        );
      }
      const saved = parseResponse(ConfirmScanResponseSchema, body);
      setScan({
        ...scan,
        confirmation: {
          selectedCandidateId: saved.selectedCandidateId,
          release: saved.release,
          libraryItem: saved.libraryItem,
          status: saved.status,
          confirmedAt: saved.confirmedAt,
          completedAt: saved.completedAt,
        },
      });
      setPollVersion((current) => current + 1);
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "The confirmation could not be retried.",
      );
    } finally {
      setActionPending(false);
    }
  }

  if (!scan && !loadingError) return <LoadingState title="Loading scan…" />;
  if (!scan && loadingError) {
    return (
      <MessageState
        title="We couldn't load this scan."
        message={loadingError}
        action="Try another scan"
      />
    );
  }
  if (!scan) return null;

  if (scan.confirmation?.status === "pending") {
    // P4.2 Task 4 (ADR-0028 amendment): the reviewed confirmation was
    // recorded, but the async pipeline hasn't projected a completed library
    // reference yet -- the poll loop above keeps checking, re-rendering
    // (and so re-evaluating staleness) every 2 seconds while pending. Past
    // a UX threshold (not a formal latency target -- Task 5 owns that),
    // offer a manual retry: `reconcileScanConfirmation` is idempotent, so
    // clicking it while the pipeline is still quietly working is harmless.
    const pendingForMs =
      Date.now() - new Date(scan.confirmation.confirmedAt).getTime();
    const isStale = pendingForMs > CONFIRMATION_STALE_AFTER_MS;
    return (
      <LoadingState
        kicker="Saving your confirmation"
        title={
          isStale
            ? "This is taking longer than usual."
            : "Saving your confirmation…"
        }
        message={
          isStale
            ? "You can wait, or retry now -- it's safe to retry even if the save is still finishing on its own."
            : "This finishes in the background. You can leave this page and return from the same link."
        }
        error={actionError ?? loadingError}
        secondaryAction={
          isStale
            ? {
                label: actionPending ? "Retrying…" : "Retry now",
                onClick: retryConfirmation,
                disabled: actionPending,
              }
            : undefined
        }
        batchId={scan.batchId}
      />
    );
  }

  if (scan.confirmation?.status === "completed") {
    const confirmation = scan.confirmation;
    if (!confirmation.release || !confirmation.libraryItem) {
      throw new Error("A completed confirmation is missing its release.");
    }
    if (loadedAlreadyCompleted.current) {
      return (
        <LoadingState
          title="Redirecting…"
          message="Opening your saved album…"
        />
      );
    }
    return (
      <main className="content-page scan-result-page">
        <section className="result-success-card">
          <span className="result-success-card__icon">
            <Icon name="check" size={28} />
          </span>
          <p className="section-kicker">Saved</p>
          <h1 ref={successHeading} tabIndex={-1}>
            {confirmation.release.title}
          </h1>
          <p className="result-artist">{confirmation.release.artist}</p>
          <p>
            Added to your {confirmation.libraryItem.list}. You can find it there
            whenever you need it.
          </p>
          <div className="button-row">
            <Link
              className="primary-button"
              href={`/${confirmation.libraryItem.list}`}
            >
              View {confirmation.libraryItem.list}
            </Link>
            <Link className="secondary-button" href="/scan">
              Scan another
            </Link>
          </div>
          {scan.candidates.length ? (
            <p>
              {scan.suggestionWrong
                ? "Recorded as the wrong album for scan accuracy. It stays in your library until you remove it. "
                : null}
              <button
                className="text-button"
                onClick={() => void markSuggestion(!scan.suggestionWrong)}
                type="button"
              >
                {scan.suggestionWrong ? "Undo wrong mark" : "Wrong album"}
              </button>
            </p>
          ) : null}
          {markError ? (
            <p className="form-error" role="alert">
              {markError}
            </p>
          ) : null}
        </section>
      </main>
    );
  }

  if (scan.status === "queued" || scan.status === "processing") {
    return (
      <LoadingState
        title={
          scan.status === "queued"
            ? "Your scan is queued."
            : "Reading the cover…"
        }
        message={`Analyzing ${scan.images.length} labeled ${scan.images.length === 1 ? "view" : "views"}. You can leave this page and return from the same link.`}
        error={actionError ?? loadingError}
        secondaryAction={{
          label: actionPending ? "Canceling…" : "Cancel scan",
          onClick: cancel,
          disabled: actionPending,
        }}
        batchId={scan.batchId}
      />
    );
  }
  if (scan.status === "awaiting_upload") {
    return (
      <MessageState
        title="This scan is waiting for an image."
        message="Start a new scan to choose and upload a cover photo."
        action="Choose a photo"
        batchId={scan.batchId}
      />
    );
  }
  if (scan.status === "canceled") {
    return (
      <LoadingState title="Redirecting…" message="This scan was dismissed." />
    );
  }
  if (scan.status === "failed") {
    return (
      <MessageState
        title="We couldn't identify this image."
        message={
          scan.attempt?.error?.message ??
          "The scan failed before a reviewable result was produced."
        }
        action="Try another photo"
        error={actionError}
        secondaryAction={{
          label: actionPending ? "Retrying…" : "Retry this scan",
          onClick: retry,
          disabled: actionPending,
        }}
        batchId={scan.batchId}
      />
    );
  }

  return (
    <main className="content-page scan-result-page">
      <header className="page-heading scan-result-heading">
        <div>
          <p className="section-kicker">
            {scan.status === "identified" ? "Suggested match" : "Review needed"}
          </p>
          <h1>Check the match.</h1>
          <p>
            Confirm the album, correct anything that is off, then choose where
            to save it. This result combined {scan.images.length} labeled{" "}
            {scan.images.length === 1 ? "view" : "views"}.
          </p>
          {scan.batchId ? <BatchLink batchId={scan.batchId} /> : null}
        </div>
        <StatusBadge status={scan.status} />
      </header>

      {scan.status === "unresolved" ? (
        <aside className="scan-tip scan-tip--result">
          <Icon name="info" size={20} />
          <div>
            <strong>No confident match was found</strong>
            <p>
              Enter the album details yourself below, or{" "}
              <button
                className="text-button"
                disabled={actionPending}
                onClick={retry}
                type="button"
              >
                {actionPending ? "retrying…" : "retry this scan"}
              </button>
              .
            </p>
            {actionError ? (
              <p className="form-error" role="alert">
                {actionError}
              </p>
            ) : null}
          </div>
        </aside>
      ) : null}

      {scan.suggestionWrong ? (
        <aside className="scan-tip scan-tip--result" role="status">
          <Icon name="info" size={20} />
          <div>
            <strong>Marked as the wrong album</strong>
            <p>
              Enter the right one below if you know it, or leave it here.{" "}
              <button
                className="text-button"
                onClick={() => void markSuggestion(false)}
                type="button"
              >
                Undo
              </button>
            </p>
          </div>
        </aside>
      ) : null}

      {scan.attempt?.needsReviewReasons.length ? (
        <aside className="scan-tip scan-tip--result">
          <Icon name="info" size={20} />
          <div>
            <strong>Why this needs your review</strong>
            <p>{scan.attempt.needsReviewReasons.join(" ")}</p>
          </div>
        </aside>
      ) : null}

      <div className="review-layout">
        <section className="candidate-panel">
          <div className="review-section-heading">
            <div>
              <p className="section-kicker">Candidates</p>
              <h2>
                {scan.candidates.length ? "Possible matches" : "No match found"}
              </h2>
            </div>
            {scan.candidates.length ? (
              <span className="button-row">
                {scan.suggestionWrong ? null : (
                  <button
                    className="text-button"
                    onClick={() => void markSuggestion(true)}
                    type="button"
                  >
                    Wrong album
                  </button>
                )}
                <button
                  className="text-button"
                  onClick={enterManually}
                  type="button"
                >
                  Enter manually
                </button>
              </span>
            ) : null}
          </div>
          {markError ? (
            <p className="form-error" role="alert">
              {markError}
            </p>
          ) : null}
          {scan.candidates.length ? (
            <div className="candidate-list">
              {scan.candidates.map((candidate) => (
                <button
                  className={`candidate-card${
                    selectedCandidateId === candidate.id ? " is-selected" : ""
                  }`}
                  key={candidate.id}
                  aria-pressed={selectedCandidateId === candidate.id}
                  onClick={() => selectCandidate(candidate)}
                  type="button"
                >
                  <span className="candidate-card__rank">{candidate.rank}</span>
                  <span>
                    <strong>{candidate.title}</strong>
                    <small>
                      {candidate.artist}
                      {candidate.releaseYear
                        ? ` · ${candidate.releaseYear}`
                        : ""}
                    </small>
                  </span>
                  <span className="candidate-card__confidence">
                    {selectedCandidateId === candidate.id ? (
                      <span>
                        Selected
                        <br />
                      </span>
                    ) : null}
                    {Math.round(candidate.confidence * 100)}%
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="empty-candidate-copy">
              The image did not produce a reliable candidate. You can still
              enter the artist and album title yourself below.
            </p>
          )}

          {selectedCandidateId ? (
            <CandidateEvidence
              candidate={scan.candidates.find(
                (candidate) => candidate.id === selectedCandidateId,
              )}
            />
          ) : null}
        </section>

        <form className="review-form" onSubmit={confirm}>
          <div className="review-section-heading">
            <div>
              <p className="section-kicker">Your confirmation</p>
              <h2>Release details</h2>
            </div>
            <button
              className="text-button"
              disabled={catalogPending || !draft.artist || !draft.title}
              onClick={searchCatalog}
              type="button"
            >
              {catalogPending ? "Searching…" : "Search MusicBrainz"}
            </button>
          </div>
          <p className="field-help">
            Check the artist and album title, then choose where to save. All
            other details are optional.
          </p>
          <p className="field-help" role="status">
            {catalogPending
              ? "Searching the catalog…"
              : catalogSearched
                ? catalogResults.length
                  ? `${catalogResults.length} catalog releases found. Check the edition before selecting one.`
                  : "No catalog releases found. You can edit the artist or title and search again, or save the details below."
                : ""}
          </p>
          {catalogError ? (
            <p className="form-error" role="alert">
              {catalogError}
            </p>
          ) : null}
          {catalogResults.length ? (
            <div className="candidate-list" aria-label="Catalog releases">
              {catalogResults.map((candidate) => (
                <button
                  className={`candidate-card candidate-card--catalog${
                    catalogReference?.releaseId ===
                    candidate.reference.releaseId
                      ? " is-selected"
                      : ""
                  }`}
                  key={candidate.reference.releaseId}
                  aria-pressed={
                    catalogReference?.releaseId ===
                    candidate.reference.releaseId
                  }
                  onClick={() => selectCatalogRelease(candidate)}
                  type="button"
                >
                  <span>
                    <strong>{candidate.title}</strong>
                    <small>
                      {[
                        candidate.artist,
                        candidate.releaseDate,
                        candidate.country,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  <span className="candidate-card__confidence">
                    {candidate.score}%
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          <div className="review-section-heading">
            <p className="field-help">
              Not sure of the exact title? Search Spotify by artist or album
              name and pick the right one to fill in the details below.
            </p>
          </div>
          <div className="field field--wide discovery-combobox">
            <label>
              <span>Search Spotify</span>
              <input
                aria-expanded={discoveryOpen && discoveryResults.length > 0}
                autoComplete="off"
                onBlur={() => {
                  // Delay so a click on a dropdown option registers first --
                  // blur fires before the option's click handler otherwise.
                  setTimeout(() => setDiscoveryOpen(false), 150);
                }}
                onChange={(event) => {
                  setDiscoveryQuery(event.target.value);
                  setDiscoveryOpen(true);
                }}
                onFocus={() => {
                  if (discoveryResults.length) setDiscoveryOpen(true);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setDiscoveryOpen(false);
                }}
                placeholder="Artist or album name"
                role="combobox"
                aria-autocomplete="list"
                aria-controls="discovery-listbox"
                value={discoveryQuery}
              />
            </label>
            {discoveryOpen &&
            (discoveryPending || discoveryError || discoverySearched) ? (
              <div
                className="discovery-dropdown"
                id="discovery-listbox"
                role="listbox"
              >
                {discoveryPending ? (
                  <p className="discovery-dropdown__status">
                    Searching Spotify…
                  </p>
                ) : discoveryError ? (
                  <p className="discovery-dropdown__status" role="alert">
                    {discoveryError}
                  </p>
                ) : discoveryResults.length ? (
                  discoveryResults.map((album) => (
                    <button
                      className="discovery-dropdown__option"
                      key={album.id}
                      onClick={() => void selectDiscoveryAlbum(album)}
                      role="option"
                      aria-selected={
                        catalogReference?.provider === "spotify" &&
                        catalogReference.releaseGroupId === album.id
                      }
                      type="button"
                    >
                      <strong>{album.title}</strong>
                      <small>
                        {[album.artist, album.releaseYear]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </button>
                  ))
                ) : (
                  <p className="discovery-dropdown__status">
                    No matches found. Try just the artist or just the album
                    name.
                  </p>
                )}
              </div>
            ) : null}
          </div>

          <div className="review-fields">
            <label className="field field--wide">
              <span>Artist</span>
              <input
                ref={artistInput}
                onChange={(event) => editDraft({ artist: event.target.value })}
                required
                value={draft.artist}
              />
            </label>
            <label className="field field--wide">
              <span>Album title</span>
              <input
                onChange={(event) => editDraft({ title: event.target.value })}
                required
                value={draft.title}
              />
            </label>
            <label className="field">
              <span>Release year</span>
              <input
                inputMode="numeric"
                max="2200"
                min="1900"
                onChange={(event) =>
                  editDraft({ releaseYear: event.target.value })
                }
                type="number"
                value={draft.releaseYear}
              />
            </label>
            <label className="field">
              <span>Label</span>
              <input
                onChange={(event) => editDraft({ label: event.target.value })}
                value={draft.label}
              />
            </label>
            <label className="field">
              <span>Catalog number</span>
              <input
                onChange={(event) =>
                  editDraft({ catalogNumber: event.target.value })
                }
                value={draft.catalogNumber}
              />
            </label>
            <label className="field">
              <span>Barcode</span>
              <input
                inputMode="numeric"
                onChange={(event) => editDraft({ barcode: event.target.value })}
                value={draft.barcode}
              />
            </label>
            <label className="field">
              <span>Release date</span>
              <input
                onChange={(event) =>
                  editDraft({ releaseDate: event.target.value })
                }
                placeholder="YYYY, YYYY-MM, or YYYY-MM-DD"
                value={draft.releaseDate}
              />
            </label>
            <label className="field">
              <span>Country</span>
              <input
                onChange={(event) => editDraft({ country: event.target.value })}
                value={draft.country}
              />
            </label>
            <label className="field">
              <span>Format</span>
              <input
                onChange={(event) => editDraft({ format: event.target.value })}
                value={draft.format}
              />
            </label>
            <label className="field">
              <span>Packaging</span>
              <input
                onChange={(event) =>
                  editDraft({ packaging: event.target.value })
                }
                value={draft.packaging}
              />
            </label>
            <label className="field">
              <span>Release status</span>
              <input
                onChange={(event) =>
                  editDraft({ releaseStatus: event.target.value })
                }
                value={draft.releaseStatus}
              />
            </label>
          </div>

          <fieldset className="list-choice">
            <legend>Save to</legend>
            <label className={draft.list === "collection" ? "is-selected" : ""}>
              <input
                checked={draft.list === "collection"}
                name="list"
                onChange={() => editDraft({ list: "collection" }, true)}
                type="radio"
              />
              <Icon name="collection" size={20} />
              <span>
                <strong>Collection</strong>
                <small>I own this record</small>
              </span>
            </label>
            <label className={draft.list === "wishlist" ? "is-selected" : ""}>
              <input
                checked={draft.list === "wishlist"}
                name="list"
                onChange={() => editDraft({ list: "wishlist" }, true)}
                type="radio"
              />
              <Icon name="heart" size={20} />
              <span>
                <strong>Wishlist</strong>
                <small>I want to find a copy</small>
              </span>
            </label>
          </fieldset>

          {draft.list === "collection" ? (
            <details className="optional-details">
              <summary>Copy details (optional)</summary>
              <div className="review-fields">
                <label className="field">
                  <span>Media condition</span>
                  <ConditionSelect
                    onChange={(value) =>
                      editDraft({ mediaCondition: value }, true)
                    }
                    value={draft.mediaCondition}
                  />
                </label>
                <label className="field">
                  <span>Sleeve condition</span>
                  <ConditionSelect
                    onChange={(value) =>
                      editDraft({ sleeveCondition: value }, true)
                    }
                    value={draft.sleeveCondition}
                  />
                </label>
                <label className="field">
                  <span>Storage location</span>
                  <input
                    onChange={(event) =>
                      editDraft({ location: event.target.value }, true)
                    }
                    value={draft.location}
                  />
                </label>
                <label className="field">
                  <span>Acquired on</span>
                  <input
                    onChange={(event) =>
                      editDraft({ acquiredAt: event.target.value }, true)
                    }
                    type="date"
                    value={draft.acquiredAt}
                  />
                </label>
                <label className="field field--wide">
                  <span>Copy notes</span>
                  <textarea
                    maxLength={2_000}
                    onChange={(event) =>
                      editDraft({ copyNotes: event.target.value }, true)
                    }
                    rows={2}
                    value={draft.copyNotes}
                  />
                </label>
              </div>
            </details>
          ) : null}

          <label className="field field--wide">
            <span>Notes (optional)</span>
            <textarea
              maxLength={2_000}
              onChange={(event) =>
                editDraft({ notes: event.target.value }, true)
              }
              rows={3}
              value={draft.notes}
            />
          </label>
          <p className="pressing-note">
            <Icon name="info" size={16} /> Only keep edition details you can
            verify from the record. The cover alone may identify the album, not
            the pressing.
          </p>
          {submitError ? (
            <p className="form-error" role="alert">
              {submitError}
            </p>
          ) : null}
          <button
            className="primary-button confirm-button"
            disabled={submitting}
          >
            <Icon name="check" size={18} />
            {submitting ? "Saving…" : `Confirm and add to ${draft.list}`}
          </button>
        </form>
      </div>
    </main>
  );
}

function CandidateEvidence({ candidate }: { candidate?: ScanCandidateResult }) {
  if (
    !candidate ||
    (!candidate.evidence.length && !candidate.warnings.length)
  ) {
    return null;
  }
  return (
    <div className="candidate-evidence">
      {candidate.evidence.length ? (
        <div>
          <strong>Evidence</strong>
          <ul>
            {candidate.evidence.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {candidate.warnings.length ? (
        <div>
          <strong>Watch for</strong>
          <ul>
            {candidate.warnings.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ConditionSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select onChange={(event) => onChange(event.target.value)} value={value}>
      <option value="">Not graded</option>
      <option value="mint">Mint</option>
      <option value="near_mint">Near Mint</option>
      <option value="very_good_plus">Very Good Plus</option>
      <option value="very_good">Very Good</option>
      <option value="good_plus">Good Plus</option>
      <option value="good">Good</option>
      <option value="fair">Fair</option>
      <option value="poor">Poor</option>
    </select>
  );
}

function StatusBadge({ status }: { status: GetScanResponse["status"] }) {
  return (
    <span
      className={`status ${
        status === "identified" ? "status--success" : "status--review"
      }`}
    >
      {status === "identified" ? "High confidence" : "Needs review"}
    </span>
  );
}

type SecondaryAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
};

function LoadingState({
  kicker = "Scan in progress",
  title,
  message = "Fetching the latest status…",
  error,
  secondaryAction,
  batchId,
}: {
  kicker?: string;
  title: string;
  message?: string;
  error?: string | null;
  secondaryAction?: SecondaryAction;
  batchId?: string | null;
}) {
  return (
    <main className="content-page scan-result-page">
      <section className="scan-state-card" aria-live="polite">
        <span className="scan-spinner" />
        <p className="section-kicker">{kicker}</p>
        <h1>{title}</h1>
        <p>{message}</p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {secondaryAction ? (
          <button
            className="text-button"
            disabled={secondaryAction.disabled}
            onClick={secondaryAction.onClick}
            type="button"
          >
            {secondaryAction.label}
          </button>
        ) : null}
        {batchId ? <BatchLink batchId={batchId} /> : null}
      </section>
    </main>
  );
}

function MessageState({
  title,
  message,
  action,
  error,
  secondaryAction,
  batchId,
}: {
  title: string;
  message: string;
  action: string;
  error?: string | null;
  secondaryAction?: SecondaryAction;
  batchId?: string | null;
}) {
  return (
    <main className="content-page scan-result-page">
      <section className="scan-state-card">
        <span className="upload-card__icon">
          <Icon name="info" size={26} />
        </span>
        <h1>{title}</h1>
        <p>{message}</p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="button-row">
          <Link className="primary-button" href="/scan">
            {action}
          </Link>
          {secondaryAction ? (
            <button
              className="secondary-button"
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
              type="button"
            >
              {secondaryAction.label}
            </button>
          ) : null}
        </div>
        {batchId ? <BatchLink batchId={batchId} /> : null}
      </section>
    </main>
  );
}

function BatchLink({ batchId }: { batchId: string }) {
  return (
    <Link className="text-button" href={`/scans/batch/${batchId}`}>
      View batch progress
    </Link>
  );
}

function draftFromCandidate(candidate: ScanCandidateResult): Draft {
  return {
    artist: candidate.artist,
    title: candidate.title,
    releaseYear: candidate.releaseYear?.toString() ?? "",
    label: candidate.label ?? "",
    catalogNumber: candidate.catalogNumber ?? "",
    barcode: candidate.barcode ?? "",
    releaseDate: candidate.releaseYear?.toString() ?? "",
    country: "",
    format: "",
    packaging: "",
    releaseStatus: "",
    list: "collection",
    notes: "",
    mediaCondition: "",
    sleeveCondition: "",
    location: "",
    copyNotes: "",
    acquiredAt: "",
  };
}

function optional(value: string) {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
