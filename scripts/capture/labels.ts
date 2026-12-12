import { z } from "zod";
import { pointSchema, type Recording } from "./recording.ts";

export type Point = z.infer<typeof pointSchema>;
export function signedArea(points: Point[]) {
  return (
    points.reduce((sum, a, i) => {
      const b = points[(i + 1) % points.length];
      return sum + a.x * b.y - b.x * a.y;
    }, 0) / 2
  );
}
const cross = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const polygon = z
  .array(pointSchema)
  .min(3)
  .max(12)
  .refine((points) => {
    const orientation = Math.sign(signedArea(points));
    return (
      Math.abs(signedArea(points)) > 0.0001 &&
      points.every((p, i) =>
        points.every(
          (q, j) =>
            j === i ||
            j === (i + 1) % points.length ||
            orientation * cross(p, points[(i + 1) % points.length], q) > 0,
        ),
      )
    );
  }, "Use a nondegenerate convex polygon in perimeter order");
const id = z.number().int().positive();
const interval = { startFrameId: id, endFrameId: id };
export const labelSchema = z
  .object({
    format: z.literal("vinylhound-capture-labels-v1"),
    clipId: z.string().min(1),
    sessionId: z.string().nullable(),
    device: z.string().nullable(),
    background: z.string().nullable(),
    source: z.enum(["physical_camera", "synthetic", "unknown"]),
    consented: z.boolean(),
    verifiedBy: z.string().min(1).nullable(),
    frames: z.array(
      z
        .object({
          id,
          visibility: z.enum(["visible", "absent", "unknown"]),
          sleeve: polygon.nullable(),
          innerArtwork: z.array(polygon),
          visibleCorners: z.tuple([
            pointSchema.nullable(),
            pointSchema.nullable(),
            pointSchema.nullable(),
            pointSchema.nullable(),
          ]),
          clipped: z.boolean().nullable(),
          handOcclusion: z.boolean().nullable(),
        })
        .strict(),
    ),
    presentations: z.array(
      z
        .object({
          id: z.string().min(1),
          coverId: z.string().min(1),
          ...interval,
          eligibility: z.enum(["eligible", "challenging"]),
          eligibleFromFrameId: id.nullable(),
          heldSequence: z.boolean(),
          directReplacementOf: z.string().nullable(),
          tags: z.array(z.string()),
        })
        .strict(),
    ),
    negatives: z.array(
      z.object({ ...interval, tags: z.array(z.string()).min(1) }).strict(),
    ),
  })
  .strict();
export type Labels = z.infer<typeof labelSchema>;
export const corpusSchema = z
  .object({
    format: z.literal("vinylhound-capture-corpus-v1"),
    datasetVersion: z.string().min(1),
    split: z.literal("development"),
    clips: z
      .array(
        z
          .object({ recording: z.string().min(1), labels: z.string().min(1) })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();

export function blankLabels(recording: Recording, clipId: string): Labels {
  return {
    format: "vinylhound-capture-labels-v1",
    clipId,
    sessionId: null,
    device: null,
    background: null,
    source: "unknown",
    consented: false,
    verifiedBy: null,
    presentations: [],
    negatives: [],
    frames: [...recording.frames.keys()].map((id) => ({
      id,
      visibility: "unknown",
      sleeve: null,
      innerArtwork: [],
      visibleCorners: [null, null, null, null],
      clipped: null,
      handOcclusion: null,
    })),
  };
}

export function validateLabels(value: unknown, recording: Recording) {
  const labels = labelSchema.parse(value);
  const frames = new Map(labels.frames.map((f) => [f.id, f]));
  if (
    frames.size !== labels.frames.length ||
    frames.size !== recording.frames.size ||
    [...frames.keys()].some((id) => !recording.frames.has(id))
  )
    throw new Error("Labels must name each retained frame exactly once");
  for (const f of frames.values()) {
    if (
      f.visibility !== "visible" &&
      (f.sleeve || f.innerArtwork.length || f.visibleCorners.some(Boolean))
    )
      throw new Error("Only visible sleeves can have labeled geometry");
    if (
      f.visibility === "visible" &&
      (f.clipped === null || f.handOcclusion === null)
    )
      throw new Error(
        "Visible frames require clipping and hand-occlusion labels",
      );
  }
  const intervals = [...labels.presentations, ...labels.negatives].sort(
    (a, b) => a.startFrameId - b.startFrameId,
  );
  let lastEnd = -1;
  for (const interval of intervals) {
    if (
      !frames.has(interval.startFrameId) ||
      !frames.has(interval.endFrameId) ||
      interval.startFrameId > interval.endFrameId ||
      interval.startFrameId <= lastEnd
    )
      throw new Error("Intervals need retained endpoints and must not overlap");
    lastEnd = interval.endFrameId;
  }
  const ids = new Set<string>();
  for (const p of labels.presentations) {
    if (ids.has(p.id)) throw new Error("Duplicate presentation ID");
    const prior = labels.presentations.find(
      (other) => other.id === p.directReplacementOf,
    );
    if (
      p.directReplacementOf !== null &&
      (!prior ||
        prior.endFrameId >= p.startFrameId ||
        labels.presentations.some(
          (other) =>
            other.startFrameId > prior.endFrameId &&
            other.endFrameId < p.startFrameId,
        ) ||
        labels.frames.some(
          (f) =>
            f.id > prior.endFrameId &&
            f.id < p.startFrameId &&
            f.visibility === "absent",
        ) ||
        labels.negatives.some(
          (n) =>
            n.startFrameId > prior.endFrameId && n.endFrameId < p.startFrameId,
        ))
    )
      throw new Error(
        "Direct replacement must follow an earlier presentation without a negative interval",
      );
    ids.add(p.id);
    if (
      (p.eligibility === "eligible" && p.eligibleFromFrameId === null) ||
      (p.eligibleFromFrameId !== null &&
        (!frames.has(p.eligibleFromFrameId) ||
          p.eligibleFromFrameId < p.startFrameId ||
          p.eligibleFromFrameId > p.endFrameId))
    )
      throw new Error("Invalid first eligible frame");
    if (
      labels.frames.some(
        (f) =>
          f.id >= p.startFrameId &&
          f.id <= p.endFrameId &&
          f.visibility === "absent",
      )
    )
      throw new Error("No-album frame inside presentation");
  }
  for (const n of labels.negatives)
    if (
      labels.frames.some(
        (f) =>
          f.id >= n.startFrameId &&
          f.id <= n.endFrameId &&
          f.visibility !== "absent",
      )
    )
      throw new Error("Negative intervals require every frame labeled absent");
  return labels;
}

/** Convex polygon intersection; handles either winding, without bounding-box shortcuts. */
export function polygonIoU(a: Point[], b: Point[]) {
  let clipped = a;
  const sign = Math.sign(signedArea(b));
  for (let i = 0; i < b.length; i++) {
    const start = b[i],
      end = b[(i + 1) % b.length],
      input = clipped;
    clipped = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j],
        q = input[(j + 1) % input.length];
      const dp = cross(start, end, p) * sign,
        dq = cross(start, end, q) * sign;
      if (dp >= 0) clipped.push(p);
      if (dp >= 0 !== dq >= 0) {
        const t = dp / (dp - dq);
        clipped.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
      }
    }
  }
  const intersection = Math.abs(signedArea(clipped));
  const union =
    Math.abs(signedArea(a)) + Math.abs(signedArea(b)) - intersection;
  return union > 0 ? intersection / union : 0;
}
