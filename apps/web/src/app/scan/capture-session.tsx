"use client";

import type { ChangeEvent } from "react";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  type BatchScanSummary,
  CompleteImageUploadResponseSchema,
  ConfirmScanResponseSchema,
  CreateBatchResponseSchema,
  CreateScanResponseSchema,
  detectImageMimeType,
  type GetBatchResponse,
  GetBatchResponseSchema,
  GetQuotaHeadroomResponseSchema,
  IMAGE_SNIFF_BYTE_LENGTH,
  type ImageMimeType,
  type CaptureMethod,
  type CropProvenance,
  type LibraryList,
  MAX_IMAGE_SIZE_BYTES,
  MAX_SCANS_PER_BATCH,
  parseResponse,
  type QuotaHeadroomReason,
  SignedUploadSchema,
  SubmitScanResponseSchema,
} from "@vinylhound/contracts";

import { createUuid } from "../../browser/uuid";
import { CoverArt } from "../cover-art";
import { setSuggestionWrong } from "../scan-feedback";
import { scanStatusLabel } from "../scan-status";
import { Icon } from "../ui";
import {
  CoverCamera,
  encode,
  freezeSharpestFrame,
  type CameraPhoto,
  type CameraFeedback,
} from "./camera/cover-camera";
import { captureGuidance } from "./camera/capture-guidance";
import { isShutterKey } from "./camera/capture-shortcuts";
import type { Corners } from "./camera/cover-detector";
import { CaptureDiagnosticsPanel } from "./camera/capture-diagnostics-panel";

const UPLOAD_CONCURRENCY = 3;
const CAPTURE_SESSION_STORAGE_KEY = "vinylhound.captureSession.v1";
const MAX_PENDING_RECORDS = 20;
const MAX_LOCAL_BYTES = 32 * 1024 * 1024;
// A camera capture uploads at once but is not submitted (which queues billable
// analysis) until this window passes, so Undo can still cancel it (ADR-0034).
const UNDO_WINDOW_MS = 5_000;
// A session restored within this window of its last save auto-resumes as
// "idle" (a refresh or an accidentally-closed tab moments ago): the single
// "Resume session" banner picks it back up exactly as before. Past this
// window a record instead comes back as "resuming", requiring an explicit
// per-record choice, so a cover photo left over from a much earlier,
// unrelated session never silently joins whatever new photos are added next.
const RESUME_STALE_AFTER_MS = 30 * 60 * 1_000;
// Mirrors /scans/batch/[batchId]'s own ACTIVE_STATUSES: a scan in one of
// these is still being worked on, so the results poll below keeps running.
const RESULT_ACTIVE_STATUSES = new Set([
  "awaiting_upload",
  "queued",
  "processing",
]);

type ProcessingStage =
  | "hashing"
  | "preparing"
  | "uploading"
  | "validating"
  | "holding"
  | "submitting";

type LastCapture = {
  clientId: string;
  number: number;
  preview: string;
  undone: boolean;
};

type RecordStatus =
  "idle" | "resuming" | "needs-recapture" | "queued" | "processing" | "failed";

type SelectedImage = {
  file: File;
  preview: string;
  captureMethod?: CaptureMethod;
  croppedPreview?: boolean;
  previewBytes?: number;
  crop?: {
    bytes: Blob;
    provenance: Omit<
      CropProvenance,
      "mimeType" | "sizeBytes" | "checksumSha256"
    >;
  };
};

type PreparedImage = SelectedImage & {
  mimeType: ImageMimeType;
  checksumSha256: string;
};

type SessionRecord = {
  clientId: string;
  fileName: string;
  image: SelectedImage | null;
  scanKey: string;
  submitKey: string;
  uploadKey: string;
  completeKey: string;
  batchId: string | null;
  scanId: string | null;
  imageId: string | null;
  imageCompleted: boolean;
  status: RecordStatus;
  stage: ProcessingStage | null;
  error: string | null;
};

type PersistedRecord = {
  clientId: string;
  fileName: string;
  scanKey: string;
  submitKey: string;
  uploadKey: string;
  completeKey: string;
  batchId: string | null;
  scanId: string | null;
  imageId: string | null;
  imageCompleted: boolean;
};

type PersistedSession = {
  batchKey: string;
  // `batchId` is retained only to restore drafts written before rollover.
  batchId?: string | null;
  batchIds?: string[];
  submittedCount?: number;
  records: PersistedRecord[];
  // ms since epoch, written on every persist. Lets rehydration tell "the
  // user just refreshed/reopened moments after this" (safe to auto-resume
  // as before) from "this is leftover from a much earlier, unrelated
  // session" (require explicit per-record confirmation before it can be
  // queued, so it never silently rides along with today's new photos).
  savedAt?: number;
};

type QuotaState =
  | { status: "unknown" }
  | { status: "ok" }
  | {
      status: "blocked";
      blockedBy: QuotaHeadroomReason | null;
      message: string;
    };

type LiveCameraState =
  "off" | "searching" | "qualifying" | "capturing" | "waiting" | "paused";

type CameraPauseReason = "quota" | "background" | "access_lost" | "capacity";

/**
 * A capture session's selected files are a client-side draft: the browser
 * loses them on refresh. What survives in `localStorage` is the queue's
 * bookkeeping — batch/scan identity and idempotency keys — so a resumed
 * record can skip straight to whichever step it actually reached rather than
 * starting over. A record whose image never finished uploading has no bytes
 * on the server either, so it comes back as "needs recapture" rather than
 * silently retrying with nothing to send.
 */
export function CaptureSession({
  candidateCaptureEnabled = false,
}: {
  candidateCaptureEnabled?: boolean;
}) {
  const router = useRouter();
  const recordsRef = useRef<SessionRecord[]>([]);
  const batchKeyRef = useRef(`capture-session-${createUuid()}`);
  const queueRef = useRef<Array<{ clientId: string; batchId: string }>>([]);
  const activeCountRef = useRef(0);
  const abortControllers = useRef<Record<string, AbortController>>({});
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const coverCameraRef = useRef<CoverCamera | null>(null);
  const manualEncodingRef = useRef(false);
  const cameraSessionRef = useRef(false);
  const cameraRequestRef = useRef(0);
  const rolloverRef = useRef<Promise<string> | null>(null);
  const batchIdsRef = useRef<string[]>([]);
  const cameraStateRef = useRef<LiveCameraState>("off");
  const encodingReservationRef = useRef(0);
  const sessionGenerationRef = useRef(0);
  const submittedCountRef = useRef(0);
  // Tracks how many records in this session have not yet been submitted.
  // React's setState updater form does not run synchronously here (these
  // calls happen inside awaited async work, outside any React event
  // handler), so a value captured from inside an updater cannot be trusted
  // immediately after calling setRecords. This ref is the reliable source
  // for "was that the last one" when deciding whether to auto-navigate.
  const pendingCountRef = useRef(0);
  // Undo windows for camera captures: when each may be submitted, and how to
  // end a window early (Finish scanning) while its record is waiting.
  const holdUntilRef = useRef<Record<string, number>>({});
  const holdReleaseRef = useRef<Record<string, () => void>>({});
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cameraCaptureCountRef = useRef(0);
  const lastCaptureIdRef = useRef<string | null>(null);
  const lastCapturePreviewRef = useRef<string | null>(null);
  const captureShortcutRef = useRef<() => void>(() => {});

  const [records, setRecords] = useState<SessionRecord[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  // This session's own completed/in-progress scans, keyed by batch ID, so
  // results can be shown inline at the bottom of this page instead of
  // requiring a visit to /scans/batch/[batchId]. Scoped to batchIdsRef (the
  // batches this page visit created), so it never surfaces an unrelated
  // historical scan.
  const [sessionBatches, setSessionBatches] = useState<
    Record<string, GetBatchResponse>
  >({});
  const [resultActionError, setResultActionError] = useState<
    Record<string, string>
  >({});
  const [resultActionPending, setResultActionPending] = useState<
    Record<string, boolean>
  >({});
  const [resultOverrides, setResultOverrides] = useState<
    Record<string, { confirmedList?: LibraryList; suggestionWrong?: boolean }>
  >({});
  const [rehydrated, setRehydrated] = useState(false);
  const [sessionRunning, setSessionRunning] = useState(false);
  const [submittedCount, setSubmittedCount] = useState(0);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>(
    {},
  );
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [quota, setQuota] = useState<QuotaState>({ status: "unknown" });
  const [cameraState, setCameraState] = useState<LiveCameraState>("off");
  const [cameraSessionActive, setCameraSessionActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  // True only when the camera is fundamentally unusable on this device/origin
  // (no getUserMedia support, an insecure context, or a denied/failed
  // permission request) -- not for a transient pause. The camera is the only
  // capture method, so this is the single case where a file-upload fallback
  // is shown; it stays hidden otherwise.
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [cameraCorners, setCameraCorners] = useState<Corners | null>(null);
  const [cameraFeedback, setCameraFeedback] = useState<CameraFeedback | null>(
    null,
  );
  const [cameraRatio, setCameraRatio] = useState(4 / 3);
  const [cameraPauseReason, setCameraPauseReason] =
    useState<CameraPauseReason | null>(null);
  // True only while the experimental candidate detector is running; the
  // shutter is always available either way (ADR-0034).
  const [autoCapture, setAutoCapture] = useState(false);
  const [lastCapture, setLastCapture] = useState<LastCapture | null>(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const [captureFlash, setCaptureFlash] = useState(0);
  const [captureAnnouncement, setCaptureAnnouncement] = useState("");
  // Only a candidate that passed every check gets an outline: tentative
  // geometry described hands and wall objects in real trials (ADR-0034).
  const outlineReady =
    cameraState === "capturing" ||
    (cameraState === "qualifying" &&
      cameraFeedback?.checks?.boundary === true &&
      cameraFeedback.checks.framing &&
      cameraFeedback.checks.detail);

  const refreshQuota = useRef(async () => {
    try {
      const headroom = parseResponse(
        GetQuotaHeadroomResponseSchema,
        await requestJson("/api/v1/quota", { method: "GET" }),
      );
      setQuota(
        headroom.admissible
          ? { status: "ok" }
          : {
              status: "blocked",
              blockedBy: headroom.blockedBy,
              message: quotaBlockedMessage(headroom.blockedBy),
            },
      );
    } catch {
      // Best-effort UX signal only; a failed check must never block the
      // session, since submit/retry remain the real, authoritative gate.
      setQuota({ status: "unknown" });
    }
  }).current;

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  // Advisory headroom can free up on its own (an active scan finishes, a
  // day/budget window rolls over); poll for that instead of retrying the
  // blocked action itself, so a still-exhausted quota never turns into a
  // tight request loop.
  useEffect(() => {
    if (quota.status !== "blocked" || sessionRunning) return;
    const interval = setInterval(() => void refreshQuota(), 20_000);
    return () => clearInterval(interval);
  }, [quota.status, sessionRunning, refreshQuota]);

  // The camera is the only capture method, so it opens as soon as the page
  // does rather than waiting for a "Use live camera" click. `startLiveCamera`
  // already no-ops once a request is in flight or the camera is already
  // active/paused, so this is safe to call unconditionally on mount.
  useEffect(() => {
    void startLiveCamera();
  }, []);

  // A live viewfinder is useful only while the session can accept another
  // record. Stop the stream as soon as advisory quota/queue pressure appears.
  useEffect(() => {
    if (quota.status === "blocked" && cameraStateRef.current !== "off") {
      pauseLiveCamera("quota");
    }
  }, [quota.status]);

  // Mirrors /scans/batch/[batchId]'s own poll(): while any scan in any batch
  // this page visit created is still active, keep refreshing every batch so
  // results appear here as analysis finishes, without requiring a visit to
  // that separate page.
  //
  // A freshly submitted scan does not attach to its batch atomically with
  // the batch's own creation: a poll can land between "batch exists" and
  // "its scan row is attached", see an empty, apparently-finished batch, and
  // (wrongly) decide there is nothing left to wait for. Comparing the total
  // scan count found so far against submittedCount -- how many records this
  // session has actually finished submitting -- catches that gap even when
  // every scan a poll did see has already reached a terminal status.
  useEffect(() => {
    if (batchIds.length === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const fetched = await Promise.all(
          batchIds.map(async (id) => {
            const response = await fetch(`/api/v1/batches/${id}`, {
              cache: "no-store",
            });
            const body = (await response.json()) as {
              error?: { message?: string };
            };
            if (!response.ok) {
              throw new Error(
                body.error?.message ?? "A batch could not be loaded.",
              );
            }
            return parseResponse(GetBatchResponseSchema, body);
          }),
        );
        if (cancelled) return;
        setSessionBatches((current) => {
          const next = { ...current };
          for (const batch of fetched) next[batch.batchId] = batch;
          return next;
        });
        const scanCount = fetched.reduce(
          (sum, batch) => sum + batch.scans.length,
          0,
        );
        const stillActive =
          sessionRunning ||
          scanCount < submittedCountRef.current ||
          fetched.some((batch) =>
            batch.scans.some((scan) => RESULT_ACTIVE_STATUSES.has(scan.status)),
          );
        if (stillActive) timer = setTimeout(poll, 2_000);
      } catch {
        if (cancelled) return;
        timer = setTimeout(poll, 4_000);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [batchIds, sessionRunning, submittedCount]);

  useEffect(() => {
    const pauseForBackgrounding = () => {
      if (
        document.visibilityState === "hidden" &&
        isLiveCameraActive(cameraStateRef.current)
      ) {
        pauseLiveCamera("background");
      }
    };
    document.addEventListener("visibilitychange", pauseForBackgrounding);
    return () =>
      document.removeEventListener("visibilitychange", pauseForBackgrounding);
  }, []);

  useEffect(
    () => () => {
      sessionGenerationRef.current += 1;
      stopLiveCamera();
      for (const controller of Object.values(abortControllers.current))
        controller.abort();
      for (const record of recordsRef.current) {
        if (record.image) URL.revokeObjectURL(record.image.preview);
      }
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      if (lastCapturePreviewRef.current)
        URL.revokeObjectURL(lastCapturePreviewRef.current);
    },
    [],
  );

  // Space is the keyboard shutter while the camera is live. The ref always
  // holds the latest capture function, so the listener never goes stale.
  useEffect(() => {
    captureShortcutRef.current = () => void captureLiveCameraFrame();
  });
  useEffect(() => {
    if (!isLiveCameraActive(cameraState)) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShutterKey(event)) return;
      event.preventDefault();
      captureShortcutRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cameraState]);

  useEffect(() => {
    const persisted = loadPersistedSession();
    if (!persisted) return;
    pendingCountRef.current = persisted.records.length;
    const restoredBatchIds = persisted.batchIds?.length
      ? persisted.batchIds
      : persisted.batchId
        ? [persisted.batchId]
        : [];
    // Within RESUME_STALE_AFTER_MS of its last save, this is almost
    // certainly the same visit continuing (a refresh, a crashed tab reopened
    // moments later): auto-resume as "idle" and reopen its batch, same as
    // before. Past that window, treat it as a leftover from a separate,
    // possibly unrelated session -- a completed record comes back "resuming"
    // instead, which requires an explicit per-record choice before it can be
    // queued, AND the old batch is not reopened: `batchKeyRef`/`batchIds`/
    // `batchId`/`submittedCount` stay at their fresh-session defaults, so a
    // stale session's old results never populate this visit's live results
    // list or "N records submitted so far" banner, and a fresh capture never
    // collides with the old session's batch-creation idempotency key.
    // Resuming a record later still works -- `resumeRecord` creates a fresh
    // batch for it on demand.
    const isRecent =
      typeof persisted.savedAt === "number" &&
      Date.now() - persisted.savedAt < RESUME_STALE_AFTER_MS;
    if (isRecent) {
      batchKeyRef.current = persisted.batchKey;
      batchIdsRef.current = restoredBatchIds;
      setBatchIds(restoredBatchIds);
      setBatchId(restoredBatchIds.at(-1) ?? null);
      submittedCountRef.current = persisted.submittedCount ?? 0;
      setSubmittedCount(submittedCountRef.current);
    }
    const restored = persisted.records.map((record) => ({
      ...record,
      batchId: isRecent
        ? (record.batchId ?? restoredBatchIds.at(-1) ?? null)
        : null,
      image: null,
      status: record.imageCompleted
        ? isRecent
          ? "idle"
          : "resuming"
        : "needs-recapture",
      stage: null,
      error: null,
    })) satisfies SessionRecord[];
    recordsRef.current = restored;
    setRecords(restored);
    setRehydrated(restored.length > 0);
  }, []);

  function persistCurrentRecords() {
    persistSession({
      batchKey: batchKeyRef.current,
      batchIds: batchIdsRef.current,
      submittedCount: submittedCountRef.current,
      savedAt: Date.now(),
      records: recordsRef.current.map(
        ({
          clientId,
          fileName,
          scanKey,
          submitKey,
          uploadKey,
          completeKey,
          batchId: recordBatchId,
          scanId,
          imageId,
          imageCompleted,
        }) => ({
          clientId,
          fileName,
          scanKey,
          submitKey,
          uploadKey,
          completeKey,
          batchId: recordBatchId,
          scanId,
          imageId,
          imageCompleted,
        }),
      ),
    });
  }

  function mutateRecords(
    update: (current: SessionRecord[]) => SessionRecord[],
  ) {
    recordsRef.current = update(recordsRef.current);
    setRecords(recordsRef.current);
    persistCurrentRecords();
  }

  /**
   * File upload is not a primary capture method -- the camera is -- but it
   * is the only way to add a photo when the camera is fundamentally
   * unusable (no getUserMedia support, an insecure context, or a denied
   * permission). Only rendered while `cameraUnavailable` is true.
   */
  function addIndependentRecords(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || sessionRunning) return;
    const accepted: File[] = [];
    let bytes = localFileBytes(recordsRef.current);
    for (const file of files) {
      if (recordsRef.current.length + accepted.length >= MAX_PENDING_RECORDS)
        break;
      if (bytes + file.size > MAX_LOCAL_BYTES) continue;
      accepted.push(file);
      bytes += file.size;
    }
    pendingCountRef.current += accepted.length;
    if (accepted.length)
      mutateRecords((current) => [
        ...current,
        ...accepted.map(createIdleRecord),
      ]);
    setGlobalError(
      accepted.length < files.length
        ? `This device can hold ${MAX_PENDING_RECORDS} pending records or 32 MB of photos at once. Add the remaining photos after uploads finish.`
        : null,
    );
  }

  function setLiveCameraState(next: LiveCameraState) {
    cameraStateRef.current = next;
    setCameraState(next);
  }

  function stopLiveCamera() {
    cameraRequestRef.current += 1;
    encodingReservationRef.current = 0;
    coverCameraRef.current?.stop();
    coverCameraRef.current = null;
    for (const track of cameraStreamRef.current?.getTracks() ?? []) {
      track.stop();
    }
    cameraStreamRef.current = null;
    setCameraCorners(null);
    setCameraFeedback(null);
    setCameraPauseReason(null);
    setAutoCapture(false);
    setLiveCameraState("off");
  }

  function pauseLiveCamera(reason: CameraPauseReason) {
    stopLiveCamera();
    setCameraPauseReason(reason);
    setLiveCameraState("paused");
  }

  async function startLiveCamera() {
    if (
      cameraStateRef.current !== "off" &&
      cameraStateRef.current !== "paused"
    ) {
      return;
    }
    if (quota.status === "blocked") {
      pauseLiveCamera("quota");
      return;
    }
    if (
      recordsRef.current.length >= MAX_PENDING_RECORDS ||
      localFileBytes(recordsRef.current) >= MAX_LOCAL_BYTES
    ) {
      pauseLiveCamera("capacity");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraUnavailable(true);
      setCameraError(
        window.isSecureContext
          ? "Live camera capture is not supported in this browser. You can upload a photo instead."
          : "Live camera capture needs HTTPS. On this computer, open http://localhost:3000/scan; from another device, use an HTTPS address, or upload a photo instead.",
      );
      return;
    }
    const requestId = ++cameraRequestRef.current;
    setCameraError(null);
    setCameraUnavailable(false);
    setCameraPauseReason(null);
    // Mount the viewfinder before permission resolves, so the stream can be
    // attached immediately after the user grants access.
    setLiveCameraState("searching");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
      });
      if (requestId !== cameraRequestRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      cameraStreamRef.current = stream;
      const pauseForLostAccess = () => {
        if (requestId === cameraRequestRef.current) {
          pauseLiveCamera("access_lost");
        }
      };
      stream.addEventListener("inactive", pauseForLostAccess, { once: true });
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", pauseForLostAccess, { once: true });
      }
      // A previously granted permission can resolve immediately. Give React a
      // frame to mount the viewfinder that was enabled just before the request.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      if (requestId !== cameraRequestRef.current) return;
      const video = cameraVideoRef.current;
      if (!video) {
        stopLiveCamera();
        return;
      }
      video.srcObject = stream;
      await video.play();
      if (requestId !== cameraRequestRef.current) return;
      cameraSessionRef.current = true;
      setCameraSessionActive(true);
      setCameraRatio(video.videoWidth / video.videoHeight || 4 / 3);
      if (candidateCaptureEnabled && typeof Worker !== "undefined") {
        try {
          const camera = new CoverCamera(
            video,
            (feedback) => {
              if (requestId !== cameraRequestRef.current) return;
              if (video.videoWidth && video.videoHeight)
                setCameraRatio(video.videoWidth / video.videoHeight);
              setLiveCameraState(feedback.phase);
              setCameraCorners(feedback.corners);
              setCameraFeedback(feedback);
            },
            (photo) => {
              if (requestId === cameraRequestRef.current)
                acceptCameraPhoto(photo);
            },
            () => {
              if (requestId !== cameraRequestRef.current) return;
              coverCameraRef.current = null;
              setAutoCapture(false);
              setCameraCorners(null);
              setCameraFeedback(null);
              setLiveCameraState("searching");
              setCameraError(
                "Automatic capture is unavailable. Use the shutter.",
              );
            },
            admitCameraPhoto,
          );
          coverCameraRef.current = camera;
          camera.start();
          setAutoCapture(true);
        } catch {
          coverCameraRef.current?.stop();
          coverCameraRef.current = null;
          setAutoCapture(false);
          setCameraError("Automatic capture is unavailable. Use the shutter.");
        }
      }
    } catch {
      if (requestId !== cameraRequestRef.current) return;
      stopLiveCamera();
      setCameraUnavailable(true);
      setCameraError(
        "We couldn't open the camera. Check permission and try again, or upload a photo instead.",
      );
    }
  }

  function acceptCameraPhoto(photo: CameraPhoto) {
    encodingReservationRef.current = 0;
    if (
      recordsRef.current.length >= MAX_PENDING_RECORDS ||
      photo.file.size > MAX_IMAGE_SIZE_BYTES ||
      localFileBytes(recordsRef.current) +
        photo.file.size +
        photo.preview.size >
        MAX_LOCAL_BYTES
    ) {
      pauseLiveCamera("capacity");
      setCameraError(
        "The captured photo exceeded the local size limit. Move the cover farther back and try again.",
      );
      return;
    }
    const record = createIdleRecord(photo.file);
    if (record.image) URL.revokeObjectURL(record.image.preview);
    record.image = {
      file: photo.file,
      preview: URL.createObjectURL(photo.preview),
      captureMethod: photo.captureMethod,
      croppedPreview: photo.cropped,
      previewBytes: photo.preview.size,
      ...(photo.crop
        ? {
            crop: {
              bytes: photo.preview,
              provenance: {
                width: photo.crop.width,
                height: photo.crop.height,
                sourceWidth: photo.crop.sourceWidth,
                sourceHeight: photo.crop.sourceHeight,
                corners: photo.crop.corners,
                transformVersion: "perspective-nearest-v1",
                capturedAt: photo.crop.capturedAt,
              },
            },
          }
        : {}),
    };
    pendingCountRef.current += 1;
    holdUntilRef.current[record.clientId] = Date.now() + UNDO_WINDOW_MS;
    mutateRecords((current) => [...current, record]);
    confirmCameraCapture(record.clientId, photo.preview);
    // Existing idempotent upload primitives handle accepted camera records;
    // the camera stays open while analysis runs, without per-record submission.
    void (async () => {
      try {
        const target = batchIdsRef.current.at(-1) ?? (await createNextBatch());
        if (
          recordsRef.current.some((item) => item.clientId === record.clientId)
        )
          enqueueRecords([record.clientId], target);
      } catch (caught) {
        setGlobalError(
          caught instanceof Error
            ? caught.message
            : "The photo was captured but couldn't be queued. Resume the session to retry.",
        );
      }
    })();
  }

  /** Passive confirmation: no tap is required to keep a capture. */
  function confirmCameraCapture(clientId: string, preview: Blob) {
    cameraCaptureCountRef.current += 1;
    const number = cameraCaptureCountRef.current;
    // The record's own preview URL is revoked once it is submitted, so the
    // viewfinder thumbnail keeps a separate URL for the most recent capture.
    if (lastCapturePreviewRef.current)
      URL.revokeObjectURL(lastCapturePreviewRef.current);
    const url = URL.createObjectURL(preview);
    lastCapturePreviewRef.current = url;
    lastCaptureIdRef.current = clientId;
    setLastCapture({ clientId, number, preview: url, undone: false });
    setCaptureAnnouncement(`Photo ${number} captured.`);
    setCaptureFlash((value) => value + 1);
    if ("vibrate" in navigator) navigator.vibrate(40);
    setUndoOpen(true);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndoOpen(false), UNDO_WINDOW_MS);
  }

  function undoLastCapture() {
    if (!lastCapture || lastCapture.undone) return;
    setCaptureAnnouncement(
      `Photo ${lastCapture.number} removed. Press the shutter to capture again.`,
    );
    // removeRecord closes the undo window and marks the thumbnail undone.
    void removeRecord(lastCapture.clientId);
  }

  /** Ends open undo windows so waiting records submit now. */
  function releaseUndoWindows() {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoOpen(false);
    holdUntilRef.current = {};
    for (const release of Object.values(holdReleaseRef.current)) release();
  }

  function waitForUndoWindow(clientId: string, signal: AbortSignal) {
    const remaining = (holdUntilRef.current[clientId] ?? 0) - Date.now();
    if (remaining <= 0 || signal.aborted) return Promise.resolve();
    updateRecord(clientId, (item) => ({ ...item, stage: "holding" }));
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        delete holdReleaseRef.current[clientId];
        resolve();
      };
      const timer = setTimeout(done, remaining);
      signal.addEventListener("abort", done, { once: true });
      holdReleaseRef.current[clientId] = done;
    });
  }

  function admitCameraPhoto(bytes: number) {
    const localBytes = localFileBytes(recordsRef.current);
    if (
      recordsRef.current.length >= MAX_PENDING_RECORDS ||
      localBytes + encodingReservationRef.current + bytes > MAX_LOCAL_BYTES
    ) {
      pauseLiveCamera("capacity");
      return false;
    }
    encodingReservationRef.current += bytes;
    return true;
  }

  function finishScanning() {
    cameraSessionRef.current = false;
    setCameraSessionActive(false);
    stopLiveCamera();
    releaseUndoWindows();
    if (batchIdsRef.current.length && pendingCountRef.current === 0) {
      router.push(`/scans/batch/${batchIdsRef.current.at(-1)}`);
    }
  }

  async function captureLiveCameraFrame() {
    if (coverCameraRef.current) {
      await coverCameraRef.current.manual();
      return;
    }
    if (
      manualEncodingRef.current ||
      !isLiveCameraActive(cameraStateRef.current)
    )
      return;
    const video = cameraVideoRef.current;
    if (!video) return;
    const generation = cameraRequestRef.current;
    const stale = () => generation !== cameraRequestRef.current;
    manualEncodingRef.current = true;
    setLiveCameraState("capturing");
    let source: HTMLCanvasElement | null = null;
    try {
      source = await freezeSharpestFrame(video, { cancelled: stale });
      // Admission failure pauses the camera, which also makes this stale.
      if (!source || stale()) return;
      if (!admitCameraPhoto(source.width * source.height * 4)) return;
      const blob = await encode(source);
      if (stale()) return;
      if (!blob) throw new Error("Camera encoding failed");
      acceptCameraPhoto({
        file: new File([blob], `live-cover-${Date.now()}.jpg`, {
          type: "image/jpeg",
        }),
        preview: blob,
        cropped: false,
        captureMethod: "camera_shutter",
      });
    } catch {
      if (!stale())
        setCameraError("The photo couldn't be captured. Try again.");
    } finally {
      if (source) source.width = source.height = 0;
      encodingReservationRef.current = 0;
      manualEncodingRef.current = false;
      // A shutter-only camera has no presentation to wait out: it is
      // immediately ready for the next cover.
      if (!stale() && cameraStateRef.current === "capturing")
        setLiveCameraState("searching");
    }
  }

  function attachRecapture(
    clientId: string,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const image: SelectedImage = {
      file,
      preview: URL.createObjectURL(file),
      captureMethod: "file_upload",
    };
    const staleScanId = recordsRef.current.find(
      (record) => record.clientId === clientId,
    )?.scanId;
    mutateRecords((current) =>
      current.map((record) =>
        record.clientId === clientId
          ? {
              ...record,
              image,
              fileName: file.name || record.fileName,
              status: "idle",
              error: null,
              // A prior attempt may have already registered an image against
              // this scan (or even just reserved it) before it was
              // interrupted. Reusing that scan would either replay its
              // /uploads idempotency key against different image bytes (a
              // conflict) or leave that stale, never-completed image
              // registration attached to the scan, which permanently blocks
              // submission server-side. A reattached photo instead starts a
              // whole new scan under fresh keys; the stale one is canceled
              // best-effort below.
              scanId: null,
              imageId: null,
              imageCompleted: false,
              scanKey: `scan-${createUuid()}`,
              submitKey: `submit-${createUuid()}`,
              uploadKey: `upload-${createUuid()}`,
              completeKey: `complete-${createUuid()}`,
            }
          : record,
      ),
    );
    if (staleScanId) {
      requestJson(`/api/v1/scans/${staleScanId}/cancel`, {
        method: "POST",
        headers: { "idempotency-key": `cancel-${clientId}` },
      }).catch(() => {
        // Best-effort: the record already moved on to a new scan.
      });
    }
  }

  async function removeRecord(clientId: string) {
    const record = recordsRef.current.find(
      (item) => item.clientId === clientId,
    );
    if (!record) return;
    delete holdUntilRef.current[clientId];
    if (lastCaptureIdRef.current === clientId) {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      setUndoOpen(false);
      setLastCapture((current) => current && { ...current, undone: true });
    }
    queueRef.current = queueRef.current.filter(
      (item) => item.clientId !== clientId,
    );
    abortControllers.current[clientId]?.abort();
    delete abortControllers.current[clientId];
    if (record.image) URL.revokeObjectURL(record.image.preview);
    pendingCountRef.current = Math.max(0, pendingCountRef.current - 1);
    mutateRecords((current) =>
      current.filter((item) => item.clientId !== clientId),
    );
    setUploadProgress((current) => dropProgress(current, clientId));
    if (record.scanId) {
      try {
        await requestJson(`/api/v1/scans/${record.scanId}/cancel`, {
          method: "POST",
          headers: { "idempotency-key": `cancel-${record.clientId}` },
        });
      } catch {
        // Best-effort: the record is already gone from this session locally.
      }
    }
  }

  function retryRecord(clientId: string) {
    if (quota.status === "blocked") return;
    mutateRecords((current) =>
      current.map((record) =>
        record.clientId === clientId
          ? { ...record, status: "idle", error: null }
          : record,
      ),
    );
    const targetBatchId = batchIdsRef.current.at(-1);
    if (targetBatchId) enqueueRecords([clientId], targetBatchId);
  }

  /**
   * Explicit per-record consent to continue a record restored from a
   * previous visit (status "resuming"): only after this does it become
   * eligible for `canStart`/auto-enqueue, so it never rides along silently
   * with photos from an unrelated new session.
   */
  async function resumeRecord(clientId: string) {
    if (quota.status === "blocked" || sessionRunning) return;
    mutateRecords((current) =>
      current.map((record) =>
        record.clientId === clientId
          ? { ...record, status: "idle", error: null }
          : record,
      ),
    );
    try {
      const targetBatchId =
        batchIdsRef.current.at(-1) ?? (await createNextBatch());
      if (recordsRef.current.some((item) => item.clientId === clientId))
        enqueueRecords([clientId], targetBatchId);
    } catch (caught) {
      setGlobalError(
        caught instanceof Error
          ? caught.message
          : "This record could not be resumed. Please try again.",
      );
    }
  }

  /**
   * Simplified approve/reject for this session's own results (no wishlist
   * choice, no retry/cancel) -- the full set of actions remains on
   * /scans/batch/[batchId] for anyone who wants it. Approve reuses the exact
   * minimal confirm payload that page already sends.
   */
  async function approveResult(scan: BatchScanSummary, list: LibraryList) {
    if (!scan.topCandidate || resultActionPending[scan.scanId]) return;
    const candidate = scan.topCandidate;
    setResultActionPending((current) => ({ ...current, [scan.scanId]: true }));
    setResultActionError((current) => ({ ...current, [scan.scanId]: "" }));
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
      setResultOverrides((current) => ({
        ...current,
        [scan.scanId]: { confirmedList: list },
      }));
    } catch (caught) {
      setResultActionError((current) => ({
        ...current,
        [scan.scanId]:
          caught instanceof Error
            ? caught.message
            : "The match could not be saved.",
      }));
    } finally {
      setResultActionPending((current) => ({
        ...current,
        [scan.scanId]: false,
      }));
    }
  }

  async function rejectResult(scan: BatchScanSummary) {
    if (resultActionPending[scan.scanId]) return;
    setResultActionPending((current) => ({ ...current, [scan.scanId]: true }));
    setResultActionError((current) => ({ ...current, [scan.scanId]: "" }));
    try {
      const suggestionWrong = await setSuggestionWrong(scan.scanId, true);
      setResultOverrides((current) => ({
        ...current,
        [scan.scanId]: { suggestionWrong },
      }));
    } catch (caught) {
      setResultActionError((current) => ({
        ...current,
        [scan.scanId]:
          caught instanceof Error ? caught.message : "That could not be saved.",
      }));
    } finally {
      setResultActionPending((current) => ({
        ...current,
        [scan.scanId]: false,
      }));
    }
  }

  async function discardSession() {
    sessionGenerationRef.current += 1;
    cameraSessionRef.current = false;
    setCameraSessionActive(false);
    stopLiveCamera();
    const toCancel = recordsRef.current.filter((record) => record.scanId);
    for (const record of recordsRef.current) {
      if (record.image) URL.revokeObjectURL(record.image.preview);
    }
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoOpen(false);
    setLastCapture(null);
    lastCaptureIdRef.current = null;
    holdUntilRef.current = {};
    queueRef.current = [];
    for (const controller of Object.values(abortControllers.current)) {
      controller.abort();
    }
    abortControllers.current = {};
    pendingCountRef.current = 0;
    recordsRef.current = [];
    setRecords([]);
    setRehydrated(false);
    setUploadProgress({});
    persistSession(null);
    batchKeyRef.current = `capture-session-${createUuid()}`;
    setBatchId(null);
    batchIdsRef.current = [];
    setBatchIds([]);
    rolloverRef.current = null;
    setSubmittedCount(0);
    submittedCountRef.current = 0;
    await Promise.allSettled(
      toCancel.map((record) =>
        requestJson(`/api/v1/scans/${record.scanId}/cancel`, {
          method: "POST",
          headers: { "idempotency-key": `cancel-${record.clientId}` },
        }).catch(() => {}),
      ),
    );
  }

  async function startSession() {
    if (sessionRunning) return;
    setGlobalError(null);
    try {
      let targetBatchId = batchId;
      if (!targetBatchId) {
        targetBatchId = await createNextBatch();
      }
      const idleIds = recordsRef.current
        .filter((record) => record.status === "idle")
        .map((record) => record.clientId);
      enqueueRecords(idleIds, targetBatchId);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError")
        return;
      setGlobalError(
        caught instanceof Error
          ? caught.message
          : "The capture session could not be started. Please try again.",
      );
    }
  }

  async function createNextBatch() {
    if (rolloverRef.current) return rolloverRef.current;
    const generation = sessionGenerationRef.current;
    const creation = (async () => {
      const batchIndex = batchIdsRef.current.length;
      const created = parseResponse(
        CreateBatchResponseSchema,
        await requestJson("/api/v1/batches", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // The position makes a retried rollover idempotent without
            // conflating it with the preceding batch in this session.
            "idempotency-key": `${batchKeyRef.current}-${batchIndex}`,
          },
          body: JSON.stringify({}),
        }),
      );
      if (generation !== sessionGenerationRef.current) {
        throw new DOMException("Session discarded", "AbortError");
      }
      batchIdsRef.current = [...batchIdsRef.current, created.batchId];
      setBatchIds(batchIdsRef.current);
      setBatchId(created.batchId);
      persistCurrentRecords();
      return created.batchId;
    })();
    rolloverRef.current = creation;
    try {
      return await creation;
    } finally {
      if (rolloverRef.current === creation) rolloverRef.current = null;
    }
  }

  function enqueueRecords(clientIds: string[], targetBatchId: string) {
    const eligible = clientIds.filter(
      (id) =>
        recordsRef.current.some((record) => record.clientId === id) &&
        !queueRef.current.some((item) => item.clientId === id) &&
        !abortControllers.current[id],
    );
    if (!eligible.length) return;
    mutateRecords((current) =>
      current.map((record) =>
        eligible.includes(record.clientId)
          ? { ...record, status: "queued" }
          : record,
      ),
    );
    queueRef.current.push(
      ...eligible.map((clientId) => ({ clientId, batchId: targetBatchId })),
    );
    pump();
  }

  function pump() {
    while (
      activeCountRef.current < UPLOAD_CONCURRENCY &&
      queueRef.current.length > 0
    ) {
      const queued = queueRef.current.shift();
      if (!queued) break;
      activeCountRef.current += 1;
      setSessionRunning(true);
      void processRecord(queued.clientId, queued.batchId).finally(() => {
        activeCountRef.current -= 1;
        if (activeCountRef.current === 0 && queueRef.current.length === 0) {
          setSessionRunning(false);
        }
        pump();
      });
    }
  }

  async function processRecord(clientId: string, targetBatchId: string) {
    const controller = new AbortController();
    const generation = sessionGenerationRef.current;
    abortControllers.current[clientId] = controller;
    const current = () =>
      !controller.signal.aborted &&
      generation === sessionGenerationRef.current &&
      recordsRef.current.some((item) => item.clientId === clientId);
    const ensureCurrent = () => {
      if (!current()) throw new DOMException("Record canceled", "AbortError");
    };
    try {
      const record = recordsRef.current.find(
        (item) => item.clientId === clientId,
      );
      if (!record) return;

      updateRecord(clientId, (item) => ({
        ...item,
        status: "processing",
        stage: "hashing",
      }));
      const prepared = record.image ? await prepareImage(record.image) : null;
      if (!prepared && !(record.imageCompleted && record.scanId)) {
        throw new Error("This record needs a photo before it can be uploaded.");
      }
      ensureCurrent();

      let scanId = record.scanId;
      if (!scanId) {
        const recordBatchId = targetBatchId;
        updateRecord(clientId, (item) => ({ ...item, stage: "preparing" }));
        updateRecord(clientId, (item) => ({
          ...item,
          batchId: recordBatchId,
        }));
        const scan = parseResponse(
          CreateScanResponseSchema,
          await requestJson("/api/v1/scans", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": record.scanKey,
            },
            body: JSON.stringify({
              source: "batch_upload",
              batchId: recordBatchId,
            }),
            signal: controller.signal,
          }),
        );
        if (!current()) {
          void requestJson(`/api/v1/scans/${scan.scanId}/cancel`, {
            method: "POST",
            headers: { "idempotency-key": `cancel-${clientId}` },
          }).catch(() => {});
          return;
        }
        if (!prepared) throw new Error("This record needs a photo.");
        validateAgainstScanLimits(prepared, scan.limits);
        scanId = scan.scanId;
        updateRecord(clientId, (item) => ({ ...item, scanId }));
      }

      if (!record.imageCompleted) {
        if (!prepared) throw new Error("This record needs a photo.");
        updateRecord(clientId, (item) => ({ ...item, stage: "preparing" }));
        const signedUpload = parseResponse(
          SignedUploadSchema,
          await requestJson(`/api/v1/scans/${scanId}/uploads`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": record.uploadKey,
            },
            body: JSON.stringify({
              filename: prepared.file.name || "record-photo",
              viewType: "front",
              mimeType: prepared.mimeType,
              sizeBytes: prepared.file.size,
              checksumSha256: prepared.checksumSha256,
              ...(prepared.captureMethod
                ? { captureMethod: prepared.captureMethod }
                : {}),
              ...(prepared.crop
                ? {
                    crop: {
                      ...prepared.crop.provenance,
                      mimeType: "image/jpeg",
                      sizeBytes: prepared.crop.bytes.size,
                      checksumSha256: await sha256(prepared.crop.bytes),
                    },
                  }
                : {}),
            }),
            signal: controller.signal,
          }),
        );
        ensureCurrent();
        updateRecord(clientId, (item) => ({ ...item, stage: "uploading" }));
        await uploadFile(
          signedUpload,
          prepared.file,
          (progress) => {
            if (current())
              setUploadProgress((value) => ({
                ...value,
                [clientId]: progress,
              }));
          },
          controller.signal,
        );
        if (prepared.crop) {
          if (!signedUpload.cropUpload)
            throw new Error("The crop upload was not signed.");
          await uploadFile(
            signedUpload.cropUpload,
            prepared.crop.bytes,
            () => {},
            controller.signal,
          );
        }
        ensureCurrent();
        updateRecord(clientId, (item) => ({ ...item, stage: "validating" }));
        parseResponse(
          CompleteImageUploadResponseSchema,
          await requestJson(
            `/api/v1/scans/${scanId}/uploads/${signedUpload.imageId}/complete`,
            {
              method: "POST",
              headers: { "idempotency-key": record.completeKey },
              signal: controller.signal,
            },
          ),
        );
        ensureCurrent();
        updateRecord(clientId, (item) => ({
          ...item,
          imageId: signedUpload.imageId,
          imageCompleted: true,
        }));
      }

      // Camera captures stay unsubmitted (no analysis queued) during their
      // undo window; Undo aborts this wait and cancels the scan.
      await waitForUndoWindow(clientId, controller.signal);
      ensureCurrent();
      delete holdUntilRef.current[clientId];
      updateRecord(clientId, (item) => ({ ...item, stage: "submitting" }));
      parseResponse(
        SubmitScanResponseSchema,
        await requestJson(`/api/v1/scans/${scanId}/submit`, {
          method: "POST",
          headers: { "idempotency-key": record.submitKey },
          signal: controller.signal,
        }),
      );
      ensureCurrent();

      if (record.image) URL.revokeObjectURL(record.image.preview);
      pendingCountRef.current = Math.max(0, pendingCountRef.current - 1);
      mutateRecords((current) =>
        current.filter((item) => item.clientId !== clientId),
      );
      submittedCountRef.current += 1;
      setSubmittedCount(submittedCountRef.current);
      persistCurrentRecords();
      setUploadProgress((current) => dropProgress(current, clientId));
      if (pendingCountRef.current === 0 && !cameraSessionRef.current) {
        persistSession(null);
        router.push(
          `/scans/batch/${batchIdsRef.current.at(-1) ?? targetBatchId}`,
        );
      }
    } catch (caught) {
      if (!current()) return;
      let failure: unknown = caught;
      if (
        caught instanceof ApiRequestError &&
        caught.code === "quota_exceeded"
      ) {
        // Advisory admission can pass and still lose the race to the
        // authoritative check at submit; refresh the banner rather than
        // silently retrying, so the user sees why and when it may clear.
        void refreshQuota();
      }
      if (
        caught instanceof ApiRequestError &&
        caught.code === "not_found" &&
        !recordsRef.current.find((item) => item.clientId === clientId)?.scanId
      ) {
        // Creating a scan only reports not_found when the saved batch is gone
        // (deleted data, or a different account in this browser). Forget the
        // stale batches once and queue the record into a new one.
        try {
          if (batchIdsRef.current.includes(targetBatchId)) {
            batchIdsRef.current = [];
            setBatchIds([]);
            setBatchId(null);
            batchKeyRef.current = `capture-session-${createUuid()}`;
            submittedCountRef.current = 0;
            setSubmittedCount(0);
          }
          updateRecord(clientId, (item) => ({ ...item, batchId: null }));
          const freshBatch =
            batchIdsRef.current.at(-1) ?? (await createNextBatch());
          if (current()) {
            delete abortControllers.current[clientId];
            enqueueRecords([clientId], freshBatch);
          }
          return;
        } catch (batchError) {
          failure = batchError;
        }
      }
      if (
        caught instanceof ApiRequestError &&
        caught.code === "batch_scan_limit"
      ) {
        try {
          // The server is authoritative: several concurrent records can all
          // discover a full batch, but they share one idempotent rollover.
          updateRecord(clientId, (item) => ({ ...item, batchId: null }));
          const nextBatch =
            batchIdsRef.current.at(-1) !== targetBatchId
              ? batchIdsRef.current.at(-1)!
              : await createNextBatch();
          if (current()) {
            delete abortControllers.current[clientId];
            enqueueRecords([clientId], nextBatch);
          }
          return;
        } catch (rolloverError) {
          failure = rolloverError;
        }
      }
      updateRecord(clientId, (item) => ({
        ...item,
        status: "failed",
        stage: null,
        error:
          failure instanceof Error
            ? failure.message
            : "This record could not be uploaded.",
      }));
    } finally {
      if (abortControllers.current[clientId] === controller)
        delete abortControllers.current[clientId];
    }
  }

  function updateRecord(
    clientId: string,
    updater: (record: SessionRecord) => SessionRecord,
  ) {
    mutateRecords((current) =>
      current.map((record) =>
        record.clientId === clientId ? updater(record) : record,
      ),
    );
  }

  const needsRecaptureCount = records.filter(
    (record) => record.status === "needs-recapture",
  ).length;
  const resumingCount = records.filter(
    (record) => record.status === "resuming",
  ).length;
  const canStart = records.some((record) => record.status === "idle");

  // Only the latest batch: a resumed session can carry forward older batch
  // ids (see the restore effect above), but this live feed is meant to track
  // "what I'm scanning right now" -- older batches stay reachable through
  // the full batch review link instead of piling up here indefinitely.
  const latestBatchId = batchIds.at(-1);
  const sessionResults = [
    ...(latestBatchId ? (sessionBatches[latestBatchId]?.scans ?? []) : []),
  ].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return (
    <main className="content-page scan-page">
      <header className="page-heading">
        <div>
          <p className="section-kicker">Capture session</p>
          <h1>Keep scanning as you browse.</h1>
          <p>
            Capture one cover photo per record with your camera. Every photo
            becomes an independently reviewable record in this session.
          </p>
        </div>
      </header>

      {rehydrated && records.length > 0 ? (
        <div className="capture-session__resume-banner" role="status">
          <p>
            We restored {records.length}{" "}
            {records.length === 1 ? "record" : "records"} from your last
            session.
            {resumingCount > 0
              ? ` ${resumingCount} ${resumingCount === 1 ? "is" : "are"} ready to resume below — choose Resume or Remove for each before starting a new session.`
              : ""}
            {needsRecaptureCount > 0
              ? ` ${needsRecaptureCount} ${needsRecaptureCount === 1 ? "needs" : "need"} a photo reattached before it can continue.`
              : ""}
          </p>
          <div className="button-row">
            <button
              className="text-button"
              onClick={discardSession}
              type="button"
            >
              Discard session
            </button>
          </div>
        </div>
      ) : null}

      {quota.status === "blocked" ? (
        <p className="capture-session__quota-banner" role="status">
          {quota.message}
          {quota.blockedBy === "active_scan_limit" ? (
            <>
              {" "}
              <Link href="/scans">Review your in-progress scans</Link> — you can
              cancel any that are stuck.
            </>
          ) : null}
        </p>
      ) : null}

      {submittedCount > 0 && batchId ? (
        <p className="capture-session__review-link" role="status">
          {submittedCount} {submittedCount === 1 ? "record" : "records"}{" "}
          submitted so far.{" "}
          <Link href={`/scans/batch/${batchId}`}>Review them now</Link>.
          {records.length > 0
            ? " Leaving this page stops pending uploads; unfinished photos will need reattaching when you return."
            : ""}
          {batchIds.length > 1 ? (
            <>
              {" "}
              Earlier batches:{" "}
              {batchIds.slice(0, -1).map((id, index) => (
                <span key={id}>
                  {index ? ", " : ""}
                  <Link href={`/scans/batch/${id}`}>Batch {index + 1}</Link>
                </span>
              ))}
              .
            </>
          ) : null}
        </p>
      ) : null}

      <section
        className="upload-card capture-session"
        aria-busy={sessionRunning}
      >
        <div className="capture-session__intro">
          <span className="upload-card__icon">
            <Icon name="camera" size={28} />
          </span>
          <h2>
            {records.length ? "Keep scanning" : "Point your camera at a cover"}
          </h2>
          <p>
            Hold one album cover in view and press the shutter. Each photo is
            handled as its own record, so you can review results separately.
          </p>
        </div>

        <div className="capture-session__actions button-row">
          {!isLiveCameraActive(cameraState) ? (
            <button
              className="secondary-button"
              disabled={quota.status === "blocked"}
              onClick={() => void startLiveCamera()}
              type="button"
            >
              <Icon name="camera" size={18} />
              {cameraState === "paused"
                ? " Resume live camera"
                : " Start camera"}
            </button>
          ) : null}
          {cameraSessionActive ? (
            <button
              className="secondary-button"
              onClick={finishScanning}
              type="button"
            >
              Finish scanning
            </button>
          ) : null}
        </div>

        {isLiveCameraActive(cameraState) ? (
          <section className="live-camera" aria-label="Live camera capture">
            <div
              className="live-camera__viewfinder"
              style={{ aspectRatio: cameraRatio }}
            >
              <video autoPlay muted playsInline ref={cameraVideoRef} />
              <span aria-hidden="true" className="live-camera__guide" />
              {cameraCorners && outlineReady ? (
                <svg
                  className="live-camera__outline"
                  data-ready="true"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polygon
                    points={cameraCorners
                      .map((point) => `${point.x * 100},${point.y * 100}`)
                      .join(" ")}
                  />
                </svg>
              ) : null}
              <span
                className={`live-camera__state live-camera__state--${cameraState}`}
              >
                {liveCameraStateLabel(cameraState, autoCapture)}
              </span>
              {captureFlash ? (
                <span
                  aria-hidden="true"
                  className="live-camera__flash"
                  key={captureFlash}
                />
              ) : null}
              {lastCapture ? (
                <div
                  className="live-camera__last"
                  data-undone={lastCapture.undone ? "true" : "false"}
                >
                  {lastCapture.undone ? null : (
                    <img alt="" src={lastCapture.preview} />
                  )}
                  <span>
                    Photo {lastCapture.number}
                    {lastCapture.undone ? " removed" : ""}
                  </span>
                  {undoOpen && !lastCapture.undone ? (
                    <button
                      aria-label={`Undo photo ${lastCapture.number}`}
                      className="live-camera__undo"
                      onClick={undoLastCapture}
                      type="button"
                    >
                      Undo
                    </button>
                  ) : null}
                </div>
              ) : null}
              <button
                aria-keyshortcuts="Space"
                aria-label="Capture photo"
                className="live-camera__shutter"
                disabled={cameraState === "capturing"}
                onClick={() => void captureLiveCameraFrame()}
                type="button"
              />
            </div>
            <p
              className="live-camera__guidance"
              aria-live="polite"
              aria-atomic="true"
            >
              {liveCameraGuidance(cameraState, autoCapture, cameraFeedback)}
            </p>
            <p className="visually-hidden" role="status">
              {captureAnnouncement}
            </p>
            {autoCapture && cameraState === "qualifying" ? (
              <label className="live-camera__hold">
                Hold steady
                <progress
                  aria-label="Steady hold progress"
                  max={1}
                  value={cameraFeedback?.progress ?? 0}
                />
              </label>
            ) : null}
            <p className="live-camera__note">
              {autoCapture
                ? "Automatic captures upload your original photo and its cover crop; the crop is used for analysis. Shutter photos use the full image."
                : "Photos upload privately and are analyzed in the background."}{" "}
              Analysis starts a few seconds after each capture, so you can undo
              a mistake. You review every result before saving a record.
            </p>
          </section>
        ) : null}

        {process.env.NODE_ENV === "development" && candidateCaptureEnabled ? (
          <CaptureDiagnosticsPanel camera={coverCameraRef} />
        ) : null}

        {cameraError ? (
          <p className="form-error" role="alert">
            {cameraError}
          </p>
        ) : null}

        {cameraUnavailable ? (
          <div className="capture-session__actions button-row">
            <label
              className={`secondary-button${sessionRunning ? " is-disabled" : ""}`}
            >
              <Icon name="upload" size={18} /> Upload a photo instead
              <input
                accept="image/jpeg,image/png,image/webp,image/gif"
                aria-label="Upload a photo instead"
                disabled={sessionRunning}
                multiple
                onChange={addIndependentRecords}
                type="file"
              />
            </label>
          </div>
        ) : null}

        {cameraState === "paused" && cameraPauseReason ? (
          <p className="capture-session__quota-banner" role="status">
            {liveCameraPauseMessage(cameraPauseReason)}
          </p>
        ) : null}

        {records.length ? (
          <div className="capture-session__queue">
            <div className="multi-view-upload__heading">
              <span
                className={`status ${sessionRunning ? "status--review" : "status--success"}`}
              >
                <Icon name={sessionRunning ? "clock" : "check"} size={14} />
                {sessionRunning
                  ? "Uploading your session…"
                  : `${records.length} ${records.length === 1 ? "record" : "records"} in this session`}
              </span>
              <h2>Your session</h2>
              <p>
                Starting this session creates one batch and adds each record to
                it independently. You can review any completed record later.
              </p>
            </div>
            <div className="capture-session__records">
              {records.map((record, recordIndex) => (
                <RecordCard
                  key={record.clientId}
                  onAttach={(event) => attachRecapture(record.clientId, event)}
                  onRemove={() => removeRecord(record.clientId)}
                  onResume={() => void resumeRecord(record.clientId)}
                  onRetry={() => retryRecord(record.clientId)}
                  progress={uploadProgress[record.clientId]}
                  record={record}
                  recordIndex={recordIndex}
                  retryDisabled={quota.status === "blocked"}
                />
              ))}
            </div>
            <div className="button-row multi-view-upload__actions">
              <button
                className="primary-button"
                disabled={
                  sessionRunning || !canStart || quota.status === "blocked"
                }
                onClick={startSession}
                type="button"
              >
                <Icon name="sparkle" size={18} />
                {sessionRunning
                  ? "Uploading…"
                  : batchId
                    ? "Resume session"
                    : "Start capture session"}
              </button>
            </div>
          </div>
        ) : null}

        {globalError ? (
          <p className="form-error" role="alert">
            {globalError}
          </p>
        ) : null}
        <small>
          {MAX_SCANS_PER_BATCH} records per batch; sessions continue into a new
          batch automatically
        </small>
      </section>

      {sessionResults.length ? (
        <section
          className="capture-session__results"
          aria-label="Scanned records"
        >
          <div className="multi-view-upload__heading">
            <h2>Scanned albums</h2>
            <p>
              Results appear here as each photo finishes analysis, while you
              keep scanning. For retry or cancel options, visit{" "}
              <Link href={`/scans/batch/${batchIds.at(-1)}`}>
                the full batch review
              </Link>
              .
            </p>
          </div>
          <div className="batch-scan-grid">
            {sessionResults.map((scan) => (
              <SessionResultCard
                error={resultActionError[scan.scanId]}
                key={scan.scanId}
                onApprove={(list) => void approveResult(scan, list)}
                onReject={() => void rejectResult(scan)}
                overrides={resultOverrides[scan.scanId]}
                pending={resultActionPending[scan.scanId] ?? false}
                scan={scan}
              />
            ))}
          </div>
        </section>
      ) : null}

      <aside className="scan-tip">
        <Icon name="info" size={20} />
        <div>
          <strong>For the best match</strong>
          <p>
            Use a clear, unobstructed front cover. A cover identifies a release
            concept, not a specific pressing.
          </p>
        </div>
      </aside>
    </main>
  );
}

const SESSION_RESULT_TONES = [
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

function toneForScan(id: string) {
  let value = 0;
  for (const character of id) value = (value + character.charCodeAt(0)) % 997;
  return SESSION_RESULT_TONES[value % SESSION_RESULT_TONES.length]!;
}

/**
 * A simplified read of a batch result: add to collection or wishlist, or
 * Reject (mark wrong album). No retry/cancel -- those stay on
 * /scans/batch/[batchId] for anyone who wants the full set of actions on a
 * given scan.
 */
function SessionResultCard({
  scan,
  overrides,
  pending,
  error,
  onApprove,
  onReject,
}: {
  scan: BatchScanSummary;
  overrides?: { confirmedList?: LibraryList; suggestionWrong?: boolean };
  pending: boolean;
  error?: string;
  onApprove: (list: LibraryList) => void;
  onReject: () => void;
}) {
  const confirmedList = overrides?.confirmedList ?? scan.confirmedList;
  const suggestionWrong = overrides?.suggestionWrong ?? scan.suggestionWrong;
  const title = scan.topCandidate?.title ?? "Untitled scan";
  const canDecide =
    !confirmedList &&
    !suggestionWrong &&
    !!scan.topCandidate &&
    (scan.status === "identified" || scan.status === "needs_review");

  return (
    <article className="batch-scan-card" data-scan-id={scan.scanId}>
      <CoverArt
        image={
          scan.thumbnailImageId
            ? { scanId: scan.scanId, imageId: scan.thumbnailImageId }
            : null
        }
        title={title}
        tone={toneForScan(scan.scanId)}
      />
      <div className="batch-scan-card__body">
        <div className="batch-scan-card__heading">
          <span
            className={`status ${
              suggestionWrong || scan.status === "failed"
                ? "status--error"
                : scan.status === "identified"
                  ? "status--success"
                  : "status--review"
            }`}
          >
            {scanStatusLabel(scan.status, {
              confirmed: !!confirmedList,
              suggestionWrong,
            })}
          </span>
          {scan.topCandidate ? (
            <div className="batch-scan-card__identity">
              <h2>{title}</h2>
              <small>{scan.topCandidate.artist}</small>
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
        {suggestionWrong && !confirmedList ? (
          <p className="batch-scan-card__confirmed" role="status">
            <Icon name="info" size={16} /> Marked wrong
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {canDecide ? (
          <div className="batch-scan-card__actions">
            <button
              className="primary-button"
              disabled={pending}
              onClick={() => onApprove("collection")}
              type="button"
            >
              <Icon name="collection" size={16} />
              {pending ? "Saving…" : "Add to collection"}
            </button>
            <button
              className="secondary-button"
              disabled={pending}
              onClick={() => onApprove("wishlist")}
              type="button"
            >
              <Icon name="heart" size={16} /> Add to wishlist
            </button>
            <button
              className="text-button batch-scan-card__mismatch"
              disabled={pending}
              onClick={onReject}
              type="button"
            >
              {pending ? "Saving…" : "Reject"}
            </button>
          </div>
        ) : null}
        {confirmedList ? (
          <div className="batch-scan-card__actions">
            <Link className="text-button" href={`/scans/${scan.scanId}`}>
              View details
            </Link>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function RecordCard({
  record,
  recordIndex,
  progress,
  onRemove,
  onResume,
  onRetry,
  retryDisabled,
  onAttach,
}: {
  record: SessionRecord;
  recordIndex: number;
  progress: number | undefined;
  onRemove: () => void;
  onResume: () => void;
  onRetry: () => void;
  retryDisabled: boolean;
  onAttach: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const removable =
    record.status === "idle" ||
    record.status === "resuming" ||
    record.status === "needs-recapture";

  return (
    <article className="capture-session__record" data-status={record.status}>
      <header>
        <strong>Record {recordIndex + 1}</strong>
        <span className={`status ${recordStatusTone(record.status)}`}>
          {recordStatusLabel(record)}
        </span>
      </header>

      {record.status === "resuming" ? (
        <div className="capture-session__recapture">
          <p>
            This photo finished uploading in a previous visit but was never
            started. Resume it to include it in your next session, or remove it
            if it&apos;s no longer wanted.
          </p>
          <div className="button-row">
            <button
              className="primary-button"
              disabled={retryDisabled}
              onClick={onResume}
              type="button"
            >
              Resume
            </button>
          </div>
        </div>
      ) : record.status === "needs-recapture" ? (
        <div className="capture-session__recapture">
          <p>
            This device lost the photo for &ldquo;{record.fileName}&rdquo;.
            Attach it again to continue.
          </p>
          <div className="button-row">
            <label className="secondary-button">
              <Icon name="camera" size={16} /> Attach photo
              <input
                accept="image/jpeg,image/png,image/webp,image/gif"
                aria-label={`Attach a photo for record ${recordIndex + 1}`}
                onChange={onAttach}
                type="file"
              />
            </label>
          </div>
        </div>
      ) : record.image ? (
        <div className="view-grid">
          <div className="view-card">
            <img
              alt={`Preview of ${record.fileName}`}
              src={record.image.preview}
            />
            <div className="view-card__body">
              {record.image.croppedPreview ? (
                <small>
                  Cover crop preview. This crop is used for analysis; your full
                  photo is kept privately.
                </small>
              ) : null}
              <small title={record.fileName}>{record.fileName}</small>
              {progress !== undefined ? (
                <div
                  aria-label={`Upload progress for ${record.fileName}`}
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={progress}
                  className="upload-progress"
                  role="progressbar"
                >
                  <span style={{ width: `${progress}%` }} />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {record.error ? (
        <p className="form-error" role="alert">
          {record.error}
        </p>
      ) : null}

      <div className="button-row">
        {record.status === "failed" ? (
          <button
            className="text-button"
            disabled={retryDisabled}
            onClick={onRetry}
            type="button"
          >
            Retry
          </button>
        ) : null}
        <button
          aria-label={
            removable
              ? `Remove record ${recordIndex + 1}`
              : `Cancel record ${recordIndex + 1}`
          }
          className="text-button capture-session__remove"
          onClick={onRemove}
          type="button"
        >
          {removable ? "Remove record" : "Cancel"}
        </button>
      </div>
    </article>
  );
}

function dropProgress(
  current: Record<string, number>,
  clientId: string,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(current).filter(([id]) => id !== clientId),
  );
}

function localFileBytes(records: SessionRecord[]) {
  return records.reduce(
    (sum, record) =>
      sum + (record.image?.file.size ?? 0) + (record.image?.previewBytes ?? 0),
    0,
  );
}

function liveCameraStateLabel(state: LiveCameraState, autoCapture: boolean) {
  switch (state) {
    case "searching":
      return autoCapture ? "Looking for a cover" : "Ready";
    case "qualifying":
      return "Hold steady";
    case "capturing":
      return "Captured";
    case "waiting":
      return "Waiting for a new cover";
    case "off":
      return "Off";
    case "paused":
      return "Paused";
  }
}

/**
 * One instruction per state. Geometric advice (move closer/back, center,
 * tilt, contrast) is deliberately absent: in real trials it described wall
 * objects and hand/background blobs rather than the sleeve (ADR-0034).
 */
function liveCameraGuidance(
  state: LiveCameraState,
  autoCapture: boolean,
  feedback: CameraFeedback | null,
) {
  if (state === "capturing") return "Saving your photo.";
  if (!autoCapture)
    return "Hold one cover in the square, then press the shutter or Space.";
  switch (state) {
    case "qualifying":
      return captureGuidance(
        feedback?.reason === "moving" ? "moving" : "ready",
      );
    case "waiting":
      return "Captured. Show the next cover, or press the shutter to capture this one again.";
    default:
      return "Hold one cover in the square. Automatic capture is experimental; press the shutter or Space at any time.";
  }
}

function liveCameraPauseMessage(reason: CameraPauseReason) {
  switch (reason) {
    case "quota":
      return "Live capture is paused until scan capacity is available.";
    case "background":
      return "Live capture paused when this page went to the background.";
    case "access_lost":
      return "Live camera access ended.";
    case "capacity":
      return "Live capture paused to keep this device responsive. Remove waiting photos, then resume.";
  }
}

function isLiveCameraActive(state: LiveCameraState) {
  return state !== "off" && state !== "paused";
}

function createIdleRecord(file: File): SessionRecord {
  return {
    clientId: createUuid(),
    fileName: file.name || "Record photo",
    image: {
      file,
      preview: URL.createObjectURL(file),
      captureMethod: "file_upload",
    },
    scanKey: `scan-${createUuid()}`,
    submitKey: `submit-${createUuid()}`,
    uploadKey: `upload-${createUuid()}`,
    completeKey: `complete-${createUuid()}`,
    batchId: null,
    scanId: null,
    imageId: null,
    imageCompleted: false,
    status: "idle",
    stage: null,
    error: null,
  };
}

function recordStatusLabel(record: SessionRecord) {
  switch (record.status) {
    case "idle":
      return "Ready";
    case "resuming":
      return "Restored · needs confirmation";
    case "needs-recapture":
      return "Needs recapture";
    case "queued":
      return "Queued";
    case "processing":
      return stageLabel(record.stage);
    case "failed":
      return "Failed";
  }
}

function recordStatusTone(status: RecordStatus) {
  if (status === "failed") return "status--error";
  if (status === "resuming" || status === "needs-recapture")
    return "status--review";
  if (status === "idle") return "status--success";
  return "status--review";
}

function stageLabel(stage: ProcessingStage | null) {
  switch (stage) {
    case "hashing":
      return "Checking image…";
    case "preparing":
      return "Preparing…";
    case "uploading":
      return "Uploading…";
    case "validating":
      return "Validating…";
    case "holding":
      return "Uploaded · analysis starts shortly";
    case "submitting":
      return "Starting…";
    default:
      return "Processing…";
  }
}

async function prepareImage(image: SelectedImage): Promise<PreparedImage> {
  const detected = detectImageMimeType(
    new Uint8Array(
      await image.file.slice(0, IMAGE_SNIFF_BYTE_LENGTH).arrayBuffer(),
    ),
  );
  if (detected.kind !== "supported") {
    throw new Error(
      detected.kind === "heif_like"
        ? `${image.file.name}: HEIC/HEIF is not supported yet. Export or convert it to JPEG and try again.`
        : `${image.file.name}: that file is not a JPEG, PNG, WebP, or GIF image.`,
    );
  }
  return {
    ...image,
    mimeType: detected.mimeType,
    checksumSha256: await sha256(image.file),
  };
}

function validateAgainstScanLimits(
  image: PreparedImage,
  limits: {
    acceptedMimeTypes: readonly ImageMimeType[];
    maxImageSizeBytes: number;
  },
) {
  if (!limits.acceptedMimeTypes.includes(image.mimeType)) {
    throw new Error(
      `${image.file.name}: choose a JPEG, PNG, WebP, or GIF image.`,
    );
  }
  if (image.file.size > limits.maxImageSizeBytes) {
    throw new Error(
      `${image.file.name}: that image is larger than the 10 MB limit.`,
    );
  }
}

async function sha256(file: Blob) {
  if (!crypto.subtle?.digest) {
    throw new Error(
      "Photo uploads need HTTPS or a browser with image hashing support. On this computer, open http://localhost:3000/scan; from another device, use an HTTPS address.",
    );
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

async function requestJson(url: string, init: RequestInit) {
  const response = await fetch(url, init);
  const body = (await response.json()) as {
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    throw new ApiRequestError(
      body.error?.message ?? "The request could not be completed.",
      body.error?.code,
    );
  }
  return body;
}

function quotaBlockedMessage(reason: QuotaHeadroomReason | null) {
  switch (reason) {
    case "active_scan_limit":
      return "You already have the maximum number of scans in progress. Retry after one finishes.";
    case "daily_analysis_limit":
      return "You've reached today's scan limit. Retry after it resets.";
    case "monthly_spend_limit":
      return "This would exceed your monthly analysis budget. Retry after the budget period resets.";
    default:
      return "Capacity is limited right now. Please try again shortly.";
  }
}

function uploadFile(
  signedUpload: {
    method: "PUT";
    url: string;
    requiredHeaders: Record<string, string>;
  },
  file: Blob,
  onProgress: (progress: number) => void,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(signedUpload.method, signedUpload.url);
    for (const [name, value] of Object.entries(signedUpload.requiredHeaders)) {
      request.setRequestHeader(name, value);
    }
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else {
        reject(new Error("The image upload was rejected. Please try again."));
      }
    });
    request.addEventListener("error", () =>
      reject(new Error("The image upload was interrupted. Please try again.")),
    );
    request.addEventListener("abort", () =>
      reject(new Error("The image upload was canceled.")),
    );
    signal.addEventListener("abort", () => request.abort());
    if (signal.aborted) {
      request.abort();
      return;
    }
    request.send(file);
  });
}

function loadPersistedSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(CAPTURE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isPersistedSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function persistSession(session: PersistedSession | null) {
  try {
    if (!session) {
      localStorage.removeItem(CAPTURE_SESSION_STORAGE_KEY);
      return;
    }
    localStorage.setItem(CAPTURE_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Best-effort: a full or blocked store should not break the session.
  }
}

function isPersistedSession(value: unknown): value is PersistedSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<PersistedSession>;
  return (
    typeof session.batchKey === "string" &&
    (session.batchId === undefined ||
      session.batchId === null ||
      typeof session.batchId === "string") &&
    (session.batchIds === undefined ||
      (Array.isArray(session.batchIds) &&
        session.batchIds.every((id) => typeof id === "string"))) &&
    (session.submittedCount === undefined ||
      (Number.isSafeInteger(session.submittedCount) &&
        session.submittedCount >= 0)) &&
    (session.savedAt === undefined || Number.isFinite(session.savedAt)) &&
    Array.isArray(session.records) &&
    session.records.every(isPersistedRecord)
  );
}

function isPersistedRecord(value: unknown): value is PersistedRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<PersistedRecord>;
  return (
    typeof record.clientId === "string" &&
    typeof record.fileName === "string" &&
    typeof record.scanKey === "string" &&
    typeof record.submitKey === "string" &&
    typeof record.uploadKey === "string" &&
    typeof record.completeKey === "string" &&
    (record.scanId === null || typeof record.scanId === "string") &&
    (record.imageId === null || typeof record.imageId === "string") &&
    typeof record.imageCompleted === "boolean"
  );
}
