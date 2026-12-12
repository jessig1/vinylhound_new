import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import {
  detectCover,
  type CoverCandidate,
  type Detection,
} from "../../apps/web/src/app/scan/camera/cover-detector.ts";
import {
  CoverTracker,
  type TrackingUpdate,
} from "../../apps/web/src/app/scan/camera/cover-tracker.ts";
import {
  CAPTURE_CONFIG_VERSION,
  DETECTOR_VERSION,
  createDetectorTrace,
  type DetectorTrace,
} from "../../apps/web/src/app/scan/camera/detector-diagnostics.ts";
import type { Recording } from "./recording.ts";

export type ReplayRow = {
  id: number;
  time: number;
  detection: Detection;
  trace: DetectorTrace;
  tracking: TrackingUpdate | null;
};
export type ReplayCapture = {
  triggerId: number;
  frameId: number;
  time: number;
  corners: CoverCandidate["corners"];
  outcome: "pending" | "delivered" | "rejected";
};
export type Replay = ReturnType<typeof replayRecording>;

export function replayRecording(recording: Recording) {
  const tracker = new CoverTracker();
  const rows: ReplayRow[] = [];
  const captures: ReplayCapture[] = [];
  const differences: Array<{ frameId: number | null; field: string }> = [];
  const detectorMs: number[] = [];
  const liveDetectorMs: number[] = [];
  const mismatch = (frameId: number | null, field: string) =>
    differences.push({ frameId, field });
  if (
    recording.manifest.detectorVersion !== DETECTOR_VERSION ||
    recording.manifest.configVersion !== CAPTURE_CONFIG_VERSION
  )
    mismatch(null, "configuration_version");
  let anchorFrameId: number | null = null;
  let pending: {
    capture: ReplayCapture;
    candidate: CoverCandidate;
    started: boolean;
  } | null = null;
  for (const event of recording.manifest.events) {
    if (event.type === "decision") {
      const live = recording.decisions.get(event.payload.id as number)!;
      const frame = recording.frames.get(live.id)!;
      const trace = createDetectorTrace();
      const began = performance.now();
      const detection = detectCover(frame, trace);
      detectorMs.push(performance.now() - began);
      liveDetectorMs.push(live.detector.processingMs);
      if (detection.reason !== live.reason)
        mismatch(frame.id, "detection_reason");
      const liveTrace = { ...live.detector, processingMs: 0 };
      if (!isDeepStrictEqual(trace, liveTrace))
        mismatch(frame.id, "detector_trace");
      let tracking: TrackingUpdate | null = null;
      if (anchorFrameId !== null) {
        tracking = tracker.inspect(frame.id, frame.time, detection);
        const state = {
          phase: tracking.phase,
          bestFrameId: tracking.best?.id ?? null,
          captureFrameId: tracking.capture?.id ?? null,
          resetReason: tracking.resetReason,
          moving: tracking.moving,
          progress: tracking.progress,
        };
        if (!isDeepStrictEqual(state, live.tracker))
          mismatch(frame.id, "tracker");
        if (tracking.capture) {
          if (pending) mismatch(frame.id, "capture_before_prior_completion");
          const capture: ReplayCapture = {
            triggerId: frame.id,
            frameId: tracking.capture.id,
            time: frame.time,
            corners: tracking.capture.candidate.corners,
            outcome: "pending",
          };
          captures.push(capture);
          pending = {
            capture,
            candidate: tracking.capture.candidate,
            started: false,
          };
        }
      } else if (
        live.tracker.phase === "searching" &&
        live.tracker.bestFrameId === null &&
        live.tracker.captureFrameId === null &&
        !live.tracker.moving &&
        live.tracker.progress === 0
      ) {
        // A recorded searching state has no prior/best/captured candidate. Earlier
        // mid-session history is excluded, never guessed or replayed as an empty tracker.
        anchorFrameId = frame.id;
      }
      rows.push({ id: frame.id, time: frame.time, detection, trace, tracking });
    } else if (
      ["capture_started", "capture_delivered", "capture_rejected"].includes(
        event.type,
      ) &&
      anchorFrameId !== null
    ) {
      const frameId =
        typeof event.payload.frameId === "number"
          ? event.payload.frameId
          : null;
      if (!pending || frameId !== pending.capture.frameId) {
        mismatch(frameId, `${event.type}_lineage`);
        continue;
      }
      if (event.type === "capture_started") {
        if (pending.started || event.payload.path !== "crop")
          mismatch(frameId, "capture_start");
        pending.started = true;
      } else {
        if (event.type === "capture_delivered") {
          if (!pending.started) mismatch(frameId, "delivery_without_start");
          tracker.capturedFrame(pending.candidate);
          pending.capture.outcome = "delivered";
        } else pending.capture.outcome = "rejected";
        pending = null;
      }
    }
  }
  if (anchorFrameId === null) mismatch(null, "no_searching_anchor");
  const skippedReasons: Record<string, number> = {};
  for (const event of recording.manifest.events)
    if (event.type === "skipped_input") {
      const key = String(event.payload.reason);
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
    }
  const pendingInputIds = [...recording.inputs.keys()].filter(
    (id) => !recording.decisions.has(id) && !recording.ignored.has(id),
  );
  const signature = createHash("sha256")
    .update(
      JSON.stringify({
        anchorFrameId,
        rows,
        captures,
        differences,
        pendingInputIds,
      }),
    )
    .digest("hex");
  return {
    anchorFrameId,
    aligned: differences.length === 0,
    differences,
    signature,
    rows,
    captures,
    pendingInputIds,
    ignoredInputIds: [...recording.ignored],
    skippedReasons,
    detectorMs,
    liveDetectorMs,
    droppedEvents: recording.manifest.summary.droppedEvents,
    droppedRawFrames: recording.manifest.summary.droppedRawFrames,
  };
}
