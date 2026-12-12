import { polygonIoU, type Labels } from "./labels.ts";
import type { Recording } from "./recording.ts";
import type { Replay, ReplayCapture } from "./replay.ts";

// Development localization metric, declared before scoring; not a release crop gate.
export const LOCALIZATION_IOU = 0.8;
const count = (values: string[]) => {
  const result: Record<string, number> = {};
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
};
export function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    median: sorted.length ? sorted[Math.ceil(sorted.length * 0.5) - 1] : null,
    p95: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
  };
}

export function scoreReplay(
  recording: Recording,
  labels: Labels,
  replay: Replay,
) {
  const verified =
    labels.consented &&
    !!labels.verifiedBy?.trim() &&
    !!labels.sessionId?.trim() &&
    !!labels.device?.trim() &&
    !!labels.background?.trim() &&
    labels.source !== "unknown";
  const frames = new Map(labels.frames.map((f) => [f.id, f]));
  const time = (id: number) => recording.inputs.get(id)!.time;
  const inRange = (
    id: number,
    range: { startFrameId: number; endFrameId: number },
  ) => id >= range.startFrameId && id <= range.endFrameId;
  function cropClass(capture: ReplayCapture) {
    const f = frames.get(capture.frameId);
    if (!f || f.visibility === "unknown") return "unscored";
    if (f.visibility === "absent") return "wrong_object";
    if (!f.sleeve) return "unscored";
    if (polygonIoU(capture.corners, f.sleeve) >= LOCALIZATION_IOU)
      return "outer_sleeve";
    if (
      f.innerArtwork.some(
        (inner) => polygonIoU(capture.corners, inner) >= LOCALIZATION_IOU,
      )
    )
      return "inner_artwork";
    return "wrong_boundary";
  }
  const classifiedCaptures = replay.captures.map((c) => ({
    ...c,
    localization: cropClass(c),
  }));
  const presentations = labels.presentations.map((p) => {
    const rows = replay.rows.filter((r) => inRange(r.id, p));
    const relevantFrames = labels.frames.filter((f) => inRange(f.id, p));
    const intervalInputs = [...recording.inputs.keys()].filter((id) =>
      inRange(id, p),
    );
    const complete =
      intervalInputs.length > 0 &&
      intervalInputs.every((id) => recording.decisions.has(id)) &&
      relevantFrames.every(
        (f) => f.visibility === "visible" && f.sleeve !== null,
      );
    const terminalCapturePending = classifiedCaptures.some(
      (c) => inRange(c.triggerId, p) && c.outcome === "pending",
    );
    const scorable =
      verified &&
      replay.aligned &&
      replay.anchorFrameId !== null &&
      p.startFrameId > replay.anchorFrameId &&
      complete &&
      !terminalCapturePending;
    const opportunities = rows.map((row) => {
      const f = frames.get(row.id)!;
      const correct = row.trace.proposals.filter(
        (proposal) =>
          proposal.corners &&
          f.sleeve &&
          polygonIoU(proposal.corners, f.sleeve) >= LOCALIZATION_IOU,
      );
      const selected = correct.find(
        (c) => c.id === row.trace.selection.selectedId,
      );
      const stage = !correct.length
        ? "no_correct_proposal"
        : row.trace.selection.vetoIds.length
          ? "disjoint_veto"
          : !selected
            ? "wrong_selection"
            : selected.reason !== "ready"
              ? `assessment:${selected.reason}`
              : "ready_target";
      return {
        frameId: row.id,
        stage,
        correctProposal: correct.length > 0,
        correctSelected: !!selected && !row.trace.selection.vetoIds.length,
      };
    });
    const captures = classifiedCaptures.filter((c) => inRange(c.triggerId, p));
    const delivered = captures.filter((c) => c.outcome === "delivered");
    // Source frame belongs to the presentation too: a stale previous sleeve is not success.
    const correct = delivered.filter(
      (c) =>
        c.localization === "outer_sleeve" &&
        inRange(c.frameId, p) &&
        (p.eligibleFromFrameId === null || c.frameId >= p.eligibleFromFrameId),
    );
    const usableTime =
      p.eligibleFromFrameId === null ? null : time(p.eligibleFromFrameId);
    const latency =
      correct.length && usableTime !== null
        ? correct[0].time - usableTime
        : null;
    const sourceMembershipErrors = delivered.filter(
      (c) => !inRange(c.frameId, p),
    ).length;
    const firstLoss = correct.length
      ? "captured_outer_sleeve"
      : !opportunities.some((o) => o.correctProposal)
        ? "no_correct_proposal"
        : !opportunities.some((o) => o.correctSelected)
          ? "selection_or_veto"
          : !opportunities.some((o) => o.stage === "ready_target")
            ? "assessment"
            : captures.some((c) => c.outcome === "pending")
              ? "capture_pending"
              : captures.some((c) => c.outcome === "rejected")
                ? "capture_rejected"
                : delivered.length
                  ? "wrong_crop_or_source"
                  : "qualification";
    return {
      id: p.id,
      coverId: p.coverId,
      eligibility: p.eligibility,
      tags: p.tags,
      heldSequence: p.heldSequence,
      directReplacementOf: p.directReplacementOf,
      scorable,
      incompleteInputsOrGeometry: !complete,
      frames: rows.length,
      framesWithCorrectProposal: opportunities.filter((o) => o.correctProposal)
        .length,
      framesWithCorrectSelectedTarget: opportunities.filter(
        (o) => o.correctSelected,
      ).length,
      frameStages: count(opportunities.map((o) => o.stage)),
      frameOutcomes: opportunities,
      trackerResets: count(
        rows.flatMap((r) =>
          r.tracking?.resetReason ? [r.tracking.resetReason] : [],
        ),
      ),
      deliveredCaptures: delivered.length,
      correctOuterCaptures: correct.length,
      wrongCrops: delivered.filter(
        (c) =>
          !inRange(c.frameId, p) ||
          (c.localization !== "outer_sleeve" && c.localization !== "unscored"),
      ).length,
      innerCrops: delivered.filter((c) => c.localization === "inner_artwork")
        .length,
      unscoredCrops: delivered.filter((c) => c.localization === "unscored")
        .length,
      sourceMembershipErrors,
      duplicates: Math.max(0, delivered.length - 1),
      pendingCaptures: captures.filter((c) => c.outcome === "pending").length,
      rejectedCaptures: captures.filter((c) => c.outcome === "rejected").length,
      // A premature capture is reported, never silently clipped to zero latency.
      latencyMs: latency,
      prematureCapture: delivered.some(
        (c) =>
          p.eligibleFromFrameId !== null && c.frameId < p.eligibleFromFrameId,
      ),
      firstLoss,
    };
  });
  const negatives = labels.negatives.map((n) => {
    const inputIds = [...recording.inputs.keys()].filter((id) =>
      inRange(id, n),
    );
    const scorable =
      verified &&
      replay.aligned &&
      replay.anchorFrameId !== null &&
      n.startFrameId > replay.anchorFrameId &&
      inputIds.every((id) => recording.decisions.has(id)) &&
      !classifiedCaptures.some(
        (c) => inRange(c.triggerId, n) && c.outcome === "pending",
      );
    const rows = replay.rows.filter((r) => inRange(r.id, n));
    return {
      ...n,
      scorable,
      durationMs: time(n.endFrameId) - time(n.startFrameId),
      observedMs: rows.reduce(
        (sum, r, i) =>
          i && r.time - rows[i - 1].time <= 300
            ? sum + r.time - rows[i - 1].time
            : sum,
        0,
      ),
      maxSampleGapMs: rows.reduce(
        (max, r, i) => (i ? Math.max(max, r.time - rows[i - 1].time) : max),
        0,
      ),
      falseCaptures: classifiedCaptures.filter(
        (c) => c.outcome === "delivered" && inRange(c.triggerId, n),
      ).length,
    };
  });
  const eligible = presentations.filter(
    (p) => p.scorable && p.eligibility === "eligible",
  );
  const challenging = presentations.filter(
    (p) => p.scorable && p.eligibility === "challenging",
  );
  return {
    clipId: labels.clipId,
    sessionId: labels.sessionId,
    source: labels.source,
    device: labels.device,
    background: labels.background,
    verified,
    aligned: replay.aligned,
    anchorFrameId: replay.anchorFrameId,
    scoringPolicy: {
      localizationIoU: LOCALIZATION_IOU,
      corners: "visible-only; unknown retained",
      cropUsefulness: "not measured by geometry",
    },
    presentations,
    negatives,
    captures: classifiedCaptures,
    summary: {
      labeledPresentations: presentations.length,
      unscoredPresentations: presentations.filter((p) => !p.scorable).length,
      eligible: eligible.length,
      eligibleCaptured: eligible.filter((p) => p.correctOuterCaptures > 0)
        .length,
      eligibleMissed: eligible.filter((p) => p.correctOuterCaptures === 0)
        .length,
      challenging: challenging.length,
      challengingCaptured: challenging.filter((p) => p.correctOuterCaptures > 0)
        .length,
      latencyMsAmongEligibleSuccesses: percentiles(
        eligible.flatMap((p) => (p.latencyMs === null ? [] : [p.latencyMs])),
      ),
      negativeMs: negatives
        .filter((n) => n.scorable)
        .reduce((sum, n) => sum + n.observedMs, 0),
      falseCaptures: negatives
        .filter((n) => n.scorable)
        .reduce((sum, n) => sum + n.falseCaptures, 0),
    },
    rejectionCounts: replay.rows.reduce(
      (counts, r) => {
        for (const [key, value] of Object.entries(r.trace.rejectionCounts))
          counts[key] = (counts[key] ?? 0) + value;
        return counts;
      },
      {} as Record<string, number>,
    ),
    omittedComponentDetails: replay.rows.reduce(
      (sum, r) => sum + r.trace.omittedComponents,
      0,
    ),
    pendingInputIds: replay.pendingInputIds,
    excludedBeforeAnchorDecisionIds: replay.rows
      .filter(
        (r) => replay.anchorFrameId === null || r.id <= replay.anchorFrameId,
      )
      .map((r) => r.id),
    unlabeledGeometryFrames: labels.frames.filter(
      (f) =>
        f.visibility === "unknown" || (f.visibility === "visible" && !f.sleeve),
    ).length,
    ignoredInputIds: replay.ignoredInputIds,
    skippedReasons: replay.skippedReasons,
    droppedEvents: replay.droppedEvents,
    droppedRawFrames: replay.droppedRawFrames,
    alignmentDifferences: replay.differences,
    replaySignature: replay.signature,
    nodeDetectorMs: percentiles(replay.detectorMs),
    recordedBrowserDetectorMs: percentiles(replay.liveDetectorMs),
  };
}

export type ClipScore = ReturnType<typeof scoreReplay>;
export function summarizeCorpus(clips: ClipScore[]) {
  const physical = clips.filter(
    (c) => c.source === "physical_camera" && c.verified && c.aligned,
  );
  const presentations = physical.flatMap((c) =>
    c.presentations
      .filter((p) => p.scorable)
      .map((p) => ({ ...p, sessionId: c.sessionId })),
  );
  const eligible = presentations.filter((p) => p.eligibility === "eligible");
  const negatives = physical.flatMap((c) =>
    c.negatives.filter((n) => n.scorable),
  );
  const counts = {
    eligiblePresentations: eligible.length,
    covers: new Set(eligible.map((p) => p.coverId)).size,
    sessions: new Set(eligible.map((p) => p.sessionId)).size,
    directReplacements: presentations.filter(
      (p) => p.directReplacementOf !== null,
    ).length,
    heldSequences: presentations.filter((p) => p.heldSequence).length,
    negativeMs: negatives.reduce((sum, n) => sum + n.observedMs, 0),
  };
  const targetMet =
    counts.eligiblePresentations >= 20 &&
    counts.covers >= 10 &&
    counts.sessions >= 2 &&
    counts.directReplacements >= 10 &&
    counts.heldSequences >= 10 &&
    counts.negativeMs >= 120_000;
  const pendingClips = clips.filter(
    (c) =>
      !c.verified ||
      !c.aligned ||
      c.presentations.some((p) => !p.scorable) ||
      c.negatives.some((n) => !n.scorable),
  ).length;
  return {
    counts,
    developmentTargetMet: targetMet,
    pendingClips,
    baselineReady: targetMet && pendingClips === 0,
    eligibleCaptured: eligible.filter((p) => p.correctOuterCaptures > 0).length,
    eligibleMissed: eligible.filter((p) => p.correctOuterCaptures === 0).length,
    firstLossCounts: count(presentations.map((p) => p.firstLoss)),
    duplicates: presentations.reduce((sum, p) => sum + p.duplicates, 0),
    wrongCrops: presentations.reduce((sum, p) => sum + p.wrongCrops, 0),
    innerCrops: presentations.reduce((sum, p) => sum + p.innerCrops, 0),
    replacementsCaptured: presentations.filter(
      (p) => p.directReplacementOf !== null && p.correctOuterCaptures > 0,
    ).length,
    falseCaptures: negatives.reduce((sum, n) => sum + n.falseCaptures, 0),
    latencyMsAmongEligibleSuccesses: percentiles(
      eligible.flatMap((p) => (p.latencyMs === null ? [] : [p.latencyMs])),
    ),
  };
}
