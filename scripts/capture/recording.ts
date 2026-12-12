import { readFile, realpath, stat, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const integer = z.number().int().nonnegative();
export const pointSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  })
  .strict();
export const cornersSchema = z.tuple([
  pointSchema,
  pointSchema,
  pointSchema,
  pointSchema,
]);
export const inputSchema = z
  .object({
    id: integer.positive(),
    time: z.number().nonnegative(),
    width: integer.min(32).max(320),
    height: integer.min(32).max(320),
    raw: z.enum(["retained", "disabled", "byte_limit"]),
  })
  .passthrough();
export const decisionSchema = z
  .object({
    id: integer.positive(),
    time: z.number().nonnegative(),
    reason: z.string(),
    detector: z
      .object({ processingMs: z.number().nonnegative() })
      .passthrough(),
    tracker: z
      .object({
        phase: z.enum(["searching", "qualifying", "capturing", "waiting"]),
        bestFrameId: integer.positive().nullable(),
        captureFrameId: integer.positive().nullable(),
        resetReason: z.string().nullable(),
        moving: z.boolean(),
        progress: z.number().min(0).max(1),
      })
      .strict(),
  })
  .passthrough();
const manifestSchema = z
  .object({
    format: z.literal("vinylhound-capture-diagnostics-v1"),
    appRevision: z.string(),
    detectorVersion: z.string(),
    configVersion: z.string(),
    startedAt: z.string(),
    rawEnabled: z.literal(true),
    summary: z
      .object({
        active: z.literal(false),
        durationMs: z.number().nonnegative(),
        droppedEvents: integer,
        droppedRawFrames: integer,
      })
      .passthrough(),
    rawFrames: z
      .array(
        z
          .object({
            id: integer.positive(),
            offset: integer,
            length: integer,
            width: integer.min(32).max(320),
            height: integer.min(32).max(320),
          })
          .strict(),
      )
      .min(1)
      .max(1500),
    events: z
      .array(
        z
          .object({
            type: z.string(),
            atMs: z.number().nonnegative(),
            payload: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .max(1500),
  })
  .passthrough();
export type Recording = ReturnType<typeof decodeRecording>;

export function decodeRecording(bytes: Buffer) {
  if (bytes.length < 4 || bytes.length > 20 * 1024 * 1024)
    throw new Error("Recording outside D01 byte bounds");
  const header = bytes.readUInt32LE(0);
  if (header > 3 * 1024 * 1024 || header + 4 > bytes.length)
    throw new Error("Invalid recording header");
  const manifest = manifestSchema.parse(
    JSON.parse(bytes.subarray(4, 4 + header).toString("utf8")),
  );
  const inputs = new Map<number, z.infer<typeof inputSchema>>();
  const decisions = new Map<number, z.infer<typeof decisionSchema>>();
  let at = -1,
    time = -1,
    lastId = 0;
  const ignored = new Set<number>();
  for (const event of manifest.events) {
    if (event.atMs < at || event.atMs > manifest.summary.durationMs + 1)
      throw new Error("Invalid event ordering/duration");
    at = event.atMs;
    if (event.type === "input") {
      const input = inputSchema.parse(event.payload);
      if (input.id <= lastId || input.time <= time)
        throw new Error("Input IDs and sample times must increase");
      inputs.set(input.id, input);
      time = input.time;
      lastId = input.id;
    } else if (event.type === "decision") {
      const decision = decisionSchema.parse(event.payload);
      if (
        !inputs.has(decision.id) ||
        decisions.has(decision.id) ||
        ignored.has(decision.id) ||
        decision.time !== inputs.get(decision.id)!.time
      )
        throw new Error("Decision without unique matching input");
      decisions.set(decision.id, decision);
    } else if (event.type === "ignored_result") {
      const id = integer.positive().parse(event.payload.id);
      if (!inputs.has(id) || ignored.has(id) || decisions.has(id))
        throw new Error("Invalid ignored result");
      ignored.add(id);
    }
  }
  let offset = 0;
  const frames = new Map<
    number,
    {
      pixels: Uint8ClampedArray;
      id: number;
      time: number;
      width: number;
      height: number;
    }
  >();
  for (const frame of manifest.rawFrames) {
    const input = inputs.get(frame.id);
    if (
      !input ||
      input.raw !== "retained" ||
      frames.has(frame.id) ||
      input.width !== frame.width ||
      input.height !== frame.height ||
      frame.offset !== offset ||
      frame.length !== frame.width * frame.height * 4
    )
      throw new Error("Invalid raw frame/input relationship");
    const start = 4 + header + offset;
    frames.set(frame.id, {
      id: frame.id,
      time: input.time,
      width: frame.width,
      height: frame.height,
      pixels: new Uint8ClampedArray(
        bytes.buffer,
        bytes.byteOffset + start,
        frame.length,
      ),
    });
    offset += frame.length;
  }
  if (offset > 16 * 1024 * 1024 || 4 + header + offset !== bytes.length)
    throw new Error("Truncated, trailing, or oversized raw data");
  for (const input of inputs.values())
    if ((input.raw === "retained") !== frames.has(input.id))
      throw new Error("Raw retention metadata mismatch");
  for (const id of decisions.keys())
    if (!frames.has(id))
      throw new Error("Cannot replay decision without raw input");
  return { manifest, inputs, decisions, frames, ignored };
}

export async function readRecording(file: string) {
  if ((await stat(file)).size > 20 * 1024 * 1024)
    throw new Error("Recording too large");
  return decodeRecording(await readFile(file));
}

export const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
export async function privateDestination(output: string) {
  const root = await realpath(repositoryRoot);
  const destination = path.join(
    await realpath(path.dirname(path.resolve(output))),
    path.basename(output),
  );
  const relative = path.relative(root, destination);
  if (
    !relative ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  )
    throw new Error("Private artifacts must be outside the repository");
  // Exclusive directory creation also refuses existing symlinks/junctions.
  await mkdir(destination);
  return destination;
}
