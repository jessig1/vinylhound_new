import { describe, expect, it } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CaptureDiagnostics } from "../../apps/web/src/app/scan/camera/capture-diagnostics.ts";
import {
  detectCover,
  type DetectorFrame,
} from "../../apps/web/src/app/scan/camera/cover-detector.ts";
import { createDetectorTrace } from "../../apps/web/src/app/scan/camera/detector-diagnostics.ts";
import { CoverTracker } from "../../apps/web/src/app/scan/camera/cover-tracker.ts";
import {
  decodeRecording,
  privateDestination,
  repositoryRoot,
} from "./recording.ts";
import { blankLabels, polygonIoU, validateLabels } from "./labels.ts";
import { replayRecording } from "./replay.ts";
import { scoreReplay, summarizeCorpus } from "./score.ts";

function image(cover: boolean, id: number, time: number): DetectorFrame {
  const pixels = new Uint8ClampedArray(320 * 240 * 4);
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      const inside = cover && x >= 80 && x <= 240 && y >= 40 && y <= 200;
      const value = inside ? 150 + ((x * 13 + y * 7) % 50) : 15;
      pixels.set([value, value, value, 255], (y * 320 + x) * 4);
    }
  return { id, time, width: 320, height: 240, pixels };
}
async function fixture(
  options: {
    pending?: boolean;
    gap?: boolean;
    ignored?: boolean;
    midHold?: boolean;
  } = {},
) {
  const recorder = new CaptureDiagnostics(true, "synthetic-test");
  const tracker = new CoverTracker();
  try {
    for (let i = 0; i < 8; i++) {
      const frame = image(
        i > 0 || !!options.midHold,
        i + 1,
        i * 150 + (options.gap && i >= 4 ? 600 : 0),
      );
      recorder.frame(frame, {
        cameraWidth: 320,
        cameraHeight: 240,
        sourceWidth: 320,
        sourceHeight: 240,
        capturedAt: new Date().toISOString(),
        mediaTime: null,
        presentedFrames: null,
      });
      if (options.pending && i === 7) continue;
      if (options.ignored && i === 7) {
        recorder.event("ignored_result", {
          id: frame.id,
          reason: "superseded_or_encoding",
        });
        continue;
      }
      const trace = createDetectorTrace();
      const detection = detectCover(frame, trace);
      const update = tracker.inspect(frame.id, frame.time, detection);
      recorder.event("decision", {
        id: frame.id,
        time: frame.time,
        reason: detection.reason,
        detector: trace,
        tracker: {
          phase: update.phase,
          bestFrameId: update.best?.id ?? null,
          captureFrameId: update.capture?.id ?? null,
          resetReason: update.resetReason,
          moving: update.moving,
          progress: update.progress,
        },
      });
      if (update.capture) {
        recorder.event("capture_started", {
          frameId: update.capture.id,
          path: "crop",
        });
        recorder.event("capture_delivered", { frameId: update.capture.id });
        tracker.capturedFrame(update.capture.candidate);
      }
    }
    recorder.stop("camera_stop");
    const bytes = Buffer.from(await recorder.rawBlob().arrayBuffer());
    const recording = decodeRecording(bytes);
    const labels = blankLabels(recording, "fixture");
    Object.assign(labels, {
      sessionId: "session-1",
      device: "synthetic",
      background: "plain",
      source: "synthetic",
      consented: true,
      verifiedBy: "test",
    });
    for (const f of labels.frames) {
      f.visibility = f.id === 1 && !options.midHold ? "absent" : "visible";
      if (f.visibility === "visible") {
        f.sleeve = [
          { x: 0.25, y: 1 / 6 },
          { x: 0.75, y: 1 / 6 },
          { x: 0.75, y: 5 / 6 },
          { x: 0.25, y: 5 / 6 },
        ];
        f.clipped = false;
        f.handOcclusion = false;
      }
    }
    labels.presentations.push({
      id: "p1",
      coverId: "cover-1",
      startFrameId: 2,
      endFrameId: 8,
      eligibility: "eligible",
      eligibleFromFrameId: 2,
      heldSequence: false,
      directReplacementOf: null,
      tags: [],
    });
    return { bytes, recording, labels: validateLabels(labels, recording) };
  } finally {
    recorder.discard();
  }
}

describe("D02 replay evidence", () => {
  it("counts false captures on negative intervals and excludes long unobserved gaps", async () => {
    for (const gap of [false, true]) {
      const { recording, labels } = await fixture({ gap });
      labels.presentations = [];
      for (const f of labels.frames)
        Object.assign(f, { visibility: "absent", sleeve: null });
      labels.negatives = [
        { startFrameId: 2, endFrameId: 8, tags: ["rectangle-distractor"] },
      ];
      const score = scoreReplay(
        recording,
        validateLabels(labels, recording),
        replayRecording(recording),
      );
      expect(score.summary.falseCaptures).toBe(gap ? 0 : 1);
      expect(score.summary.negativeMs).toBe(gap ? 750 : 900);
      expect(score.summary.eligible).toBe(0);
    }
  });
  it("reports duplicates independently of correct outer localization", async () => {
    const { recording, labels } = await fixture();
    const replay = replayRecording(recording);
    replay.captures.push({ ...replay.captures[0], triggerId: 7, time: 900 });
    const p = scoreReplay(recording, labels, replay).presentations[0];
    expect(p).toMatchObject({ correctOuterCaptures: 2, duplicates: 1 });
  });
  it("does not count a best frame frozen before eligibility as a valid eligible capture", async () => {
    const { recording, labels } = await fixture();
    labels.presentations[0].eligibleFromFrameId = 3;
    const p = scoreReplay(recording, labels, replayRecording(recording))
      .presentations[0];
    expect(p).toMatchObject({
      correctOuterCaptures: 0,
      prematureCapture: true,
      latencyMs: null,
    });
  });
  it("refuses a false direct-replacement label across visible removal", async () => {
    const { recording, labels } = await fixture();
    const first = labels.presentations[0];
    first.endFrameId = 3;
    Object.assign(labels.frames[3], { visibility: "absent", sleeve: null });
    labels.presentations.push({
      ...first,
      id: "p2",
      coverId: "another-cover",
      startFrameId: 5,
      endFrameId: 8,
      eligibleFromFrameId: 5,
      directReplacementOf: first.id,
    });
    expect(() => validateLabels(labels, recording)).toThrow(
      /Direct replacement/,
    );
  });
  it("fails alignment on a capture delivered from the wrong source frame", async () => {
    const { recording } = await fixture();
    recording.manifest.events.find(
      (e) => e.type === "capture_delivered",
    )!.payload.frameId = 3;
    const replay = replayRecording(recording);
    expect(replay.aligned).toBe(false);
    expect(replay.differences).toContainEqual({
      frameId: 3,
      field: "capture_delivered_lineage",
    });
  });
  it("reproduces the frozen best-frame capture and deterministic decisions", async () => {
    const { recording, labels } = await fixture();
    const replay = replayRecording(recording);
    expect(replay.aligned).toBe(true);
    expect(replay.anchorFrameId).toBe(1);
    expect(replay.captures).toMatchObject([
      { triggerId: 6, frameId: 2, outcome: "delivered" },
    ]);
    expect(replayRecording(recording).signature).toBe(replay.signature);
    const score = scoreReplay(recording, labels, replay);
    expect(score.summary).toMatchObject({
      eligible: 1,
      eligibleCaptured: 1,
      eligibleMissed: 0,
    });
    expect(score.presentations[0].latencyMs).toBe(600);
    expect(score.presentations[0].duplicates).toBe(0);
    expect(summarizeCorpus([score]).counts.eligiblePresentations).toBe(0);
    expect(summarizeCorpus([score]).baselineReady).toBe(false);
  });
  it("counts inner-artwork capture as wrong localization, not success", async () => {
    const { recording, labels } = await fixture();
    for (const f of labels.frames.filter((f) => f.sleeve)) {
      f.innerArtwork = [f.sleeve!];
      f.sleeve = [
        { x: 0.1, y: 0.05 },
        { x: 0.9, y: 0.05 },
        { x: 0.9, y: 0.95 },
        { x: 0.1, y: 0.95 },
      ];
    }
    const score = scoreReplay(
      recording,
      validateLabels(labels, recording),
      replayRecording(recording),
    );
    expect(score.summary).toMatchObject({
      eligibleCaptured: 0,
      eligibleMissed: 1,
    });
    expect(score.presentations[0]).toMatchObject({
      deliveredCaptures: 1,
      innerCrops: 1,
      wrongCrops: 1,
    });
  });
  it("keeps pending and ignored inputs out of scored misses", async () => {
    for (const option of [{ pending: true }, { ignored: true }]) {
      const { recording, labels } = await fixture(option);
      const replay = replayRecording(recording);
      expect(replay.aligned).toBe(true);
      expect(
        option.pending ? replay.pendingInputIds : replay.ignoredInputIds,
      ).toEqual([8]);
      const score = scoreReplay(recording, labels, replay);
      expect(score.summary).toMatchObject({
        eligible: 0,
        eligibleMissed: 0,
        unscoredPresentations: 1,
      });
    }
  });
  it("preserves a sampling gap that prevents the hold qualification", async () => {
    const { recording, labels } = await fixture({ gap: true });
    const replay = replayRecording(recording);
    expect(replay.aligned).toBe(true);
    expect(replay.captures).toHaveLength(0);
    expect(
      scoreReplay(recording, labels, replay).presentations[0].trackerResets
        .detection_gap,
    ).toBe(1);
  });
  it("does not guess tracker history for a clip starting mid-hold", async () => {
    const { recording, labels } = await fixture({ midHold: true });
    const replay = replayRecording(recording);
    expect(replay.aligned).toBe(false);
    expect(replay.anchorFrameId).toBeNull();
    expect(scoreReplay(recording, labels, replay).summary.eligible).toBe(0);
  });
  it("rejects scoring when recorded selection differs from replay", async () => {
    const { recording, labels } = await fixture();
    recording.decisions.get(3)!.detector.selection = { selectedId: 999 };
    const replay = replayRecording(recording);
    expect(replay.differences).toContainEqual({
      frameId: 3,
      field: "detector_trace",
    });
    expect(scoreReplay(recording, labels, replay).summary.eligible).toBe(0);
  });
  it("treats an unfinished capture as censored, not a successful delivery or a miss", async () => {
    const { recording, labels } = await fixture();
    const triggerIndex = recording.manifest.events.findIndex(
      (e) => e.type === "capture_started",
    );
    recording.manifest.events = recording.manifest.events.slice(
      0,
      triggerIndex + 1,
    );
    labels.presentations[0].endFrameId = 6;
    const replay = replayRecording(recording);
    expect(replay.captures[0].outcome).toBe("pending");
    expect(scoreReplay(recording, labels, replay).summary).toMatchObject({
      eligibleCaptured: 0,
      eligibleMissed: 0,
    });
  });
  it("does not invent hidden sleeve geometry or maintainer verification", async () => {
    const { recording, labels } = await fixture();
    labels.frames[3].sleeve = null;
    const replay = replayRecording(recording);
    expect(
      scoreReplay(recording, labels, replay).summary.unscoredPresentations,
    ).toBe(1);
    const blank = blankLabels(recording, "draft");
    expect(blank.verifiedBy).toBeNull();
    expect(blank.consented).toBe(false);
    expect(
      blank.frames.every((f) => f.visibleCorners.every((p) => p === null)),
    ).toBe(true);
  });
  it("rejects malformed containers and misaligned input metadata", async () => {
    const { bytes, recording } = await fixture();
    expect(() =>
      decodeRecording(bytes.subarray(0, bytes.length - 1)),
    ).toThrow();
    expect(() =>
      decodeRecording(Buffer.concat([bytes, Buffer.from([0])])),
    ).toThrow();
    const header = bytes.readUInt32LE(0);
    const badManifest = structuredClone(recording.manifest);
    badManifest.rawFrames[1].offset = 0;
    const encoded = Buffer.from(JSON.stringify(badManifest));
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32LE(encoded.length);
    expect(() =>
      decodeRecording(
        Buffer.concat([prefix, encoded, bytes.subarray(4 + header)]),
      ),
    ).toThrow();
  });
  it("validates interval endpoints, negatives, and polygon geometry", async () => {
    const { recording, labels } = await fixture();
    const bad = structuredClone(labels);
    bad.negatives.push({ startFrameId: 3, endFrameId: 5, tags: ["plain"] });
    expect(() => validateLabels(bad, recording)).toThrow(/overlap/);
    bad.negatives = [];
    bad.frames[1].sleeve = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: 1, y: 0 },
    ];
    expect(() => validateLabels(bad, recording)).toThrow(/convex/);
    const outer = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const inner = [
      { x: 0.25, y: 0.25 },
      { x: 0.75, y: 0.25 },
      { x: 0.75, y: 0.75 },
      { x: 0.25, y: 0.75 },
    ];
    expect(polygonIoU(outer, inner)).toBeCloseTo(0.25);
    expect(polygonIoU([...inner].reverse(), outer)).toBeCloseTo(0.25);
    expect(polygonIoU(outer, outer)).toBe(1);
  });
  it("refuses repository outputs and existing private destinations", async () => {
    await expect(
      privateDestination(path.join(repositoryRoot, "d02-private-forbidden")),
    ).rejects.toThrow(/outside/);
    const temp = await mkdtemp(path.join(tmpdir(), "vh-d02-test-"));
    try {
      await mkdir(path.join(temp, "existing"));
      await expect(
        privateDestination(path.join(temp, "existing")),
      ).rejects.toThrow();
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
});
