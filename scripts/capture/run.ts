import { readFile, writeFile, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type sharpType from "sharp";
import { blankLabels, corpusSchema, validateLabels } from "./labels.ts";
import { labelPage } from "./label-page.ts";
import {
  readRecording,
  privateDestination,
  repositoryRoot,
} from "./recording.ts";
import { replayRecording } from "./replay.ts";
import { scoreReplay, summarizeCorpus, type ClipScore } from "./score.ts";

async function readJson(file: string) {
  if ((await stat(file)).size > 4 * 1024 * 1024)
    throw new Error("JSON exceeds 4 MiB limit");
  return JSON.parse(await readFile(file, "utf8")) as unknown;
}
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const [command, input, output, ...extras] = process.argv.slice(2);
try {
  if (
    !input ||
    !output ||
    extras.some((arg) => arg !== "--require-complete") ||
    !["init", "replay"].includes(command)
  )
    throw new Error(
      "Usage: npm run capture:d02 -- init <recording.vhc> <new-private-directory> | replay <corpus.json> <new-private-report-directory> [--require-complete]",
    );
  if (command === "init") {
    const recording = await readRecording(input);
    const labels = blankLabels(recording, path.basename(path.resolve(output)));
    const destination = await privateDestination(output);
    const require = createRequire(
      new URL("../../apps/web/package.json", import.meta.url),
    );
    const sharp = require("sharp") as typeof sharpType;
    await copyFile(input, path.join(destination, "capture.vhc"));
    for (const frame of recording.frames.values()) {
      await sharp(frame.pixels, {
        raw: { width: frame.width, height: frame.height, channels: 4 },
      })
        .png()
        .toFile(path.join(destination, `frame-${frame.id}.png`));
    }
    await writeFile(path.join(destination, "labels.json"), json(labels), {
      flag: "wx",
    });
    await writeFile(path.join(destination, "label.html"), labelPage(labels), {
      flag: "wx",
    });
    await writeFile(
      path.join(destination, "trace.json"),
      json(recording.manifest),
      { flag: "wx" },
    );
    await writeFile(
      path.join(destination, "corpus.json"),
      json({
        format: "vinylhound-capture-corpus-v1",
        datasetVersion: "development-draft-1",
        split: "development",
        clips: [{ recording: "capture.vhc", labels: "labels.json" }],
      }),
      { flag: "wx" },
    );
    console.log(
      `Prepared ${labels.frames.length} private frames. Open label.html; labels are unverified and D02 remains pending.`,
    );
  } else {
    const corpus = corpusSchema.parse(await readJson(input));
    const directory = path.dirname(path.resolve(input));
    const scores: ClipScore[] = [];
    const evidence: Array<{
      clipId: string;
      recordingSha256: string;
      labelsSha256: string;
    }> = [];
    const hashes = new Set<string>(),
      starts = new Set<string>(),
      clipIds = new Set<string>();
    const revisions = new Set<string>();
    // Process clips sequentially; at most one bounded D01 recording is in memory.
    for (const clip of corpus.clips) {
      const file = path.resolve(directory, clip.recording);
      const recording = await readRecording(file);
      const hash = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
      if (hashes.has(hash) || starts.has(recording.manifest.startedAt))
        throw new Error(
          "Duplicate recording/export would inflate the corpus denominator",
        );
      hashes.add(hash);
      starts.add(recording.manifest.startedAt);
      revisions.add(recording.manifest.appRevision);
      const labels = validateLabels(
        await readJson(path.resolve(directory, clip.labels)),
        recording,
      );
      if (clipIds.has(labels.clipId)) throw new Error("Duplicate clip ID");
      clipIds.add(labels.clipId);
      evidence.push({
        clipId: labels.clipId,
        recordingSha256: hash,
        labelsSha256: createHash("sha256")
          .update(JSON.stringify(labels))
          .digest("hex"),
      });
      const replay = replayRecording(recording);
      scores.push(scoreReplay(recording, labels, replay));
    }
    const summary = summarizeCorpus(scores);
    const revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repositoryRoot,
      encoding: "utf8",
    }).trim();
    const dirty =
      execFileSync("git", ["status", "--porcelain"], {
        cwd: repositoryRoot,
        encoding: "utf8",
      }).trim().length > 0;
    const destination = await privateDestination(output);
    const implementationHash = createHash("sha256");
    for (const file of [
      "apps/web/src/app/scan/camera/cover-detector.ts",
      "apps/web/src/app/scan/camera/cover-tracker.ts",
      "apps/web/src/app/scan/camera/detector-diagnostics.ts",
      "scripts/capture/recording.ts",
      "scripts/capture/labels.ts",
      "scripts/capture/replay.ts",
      "scripts/capture/score.ts",
      "scripts/capture/run.ts",
    ])
      implementationHash
        .update(file)
        .update(await readFile(path.join(repositoryRoot, file)));
    await writeFile(
      path.join(destination, "report.json"),
      json({
        format: "vinylhound-capture-baseline-v1",
        datasetVersion: corpus.datasetVersion,
        split: corpus.split,
        revision,
        dirty,
        implementationSha256: implementationHash.digest("hex"),
        runtime: {
          node: process.version,
          platform: process.platform,
          arch: process.arch,
        },
        evidence,
        recordedRevisions: [...revisions],
        summary,
        clips: scores,
      }),
      { flag: "wx" },
    );
    const sanitized =
      `# D02 replay summary\n\nStatus: ${summary.baselineReady ? "development baseline available; not a release gate" : "pending real corpus/labels/alignment"}.\n\n` +
      `Replay revision: ${revision}${dirty ? " (dirty)" : ""}.\n\n` +
      `Only verified, aligned physical-camera presentations count toward the development target. Synthetic cases are excluded.\n\n` +
      "| Metric | Count |\n| --- | --- |\n" +
      Object.entries(summary.counts)
        .map(([key, value]) => `| ${key} | ${value} |`)
        .join("\n") +
      `\n\nEligible outer-sleeve captures: ${summary.eligibleCaptured}; misses: ${summary.eligibleMissed}. ` +
      `False captures: ${summary.falseCaptures}; duplicates: ${summary.duplicates}; wrong crops: ${summary.wrongCrops}; inner-artwork crops: ${summary.innerCrops}.\n\n` +
      `Latency among eligible successes (sample-time to trigger): ${JSON.stringify(summary.latencyMsAmongEligibleSuccesses)}. Misses are excluded from latency, retained above.\n\n` +
      `Geometry uses polygon IoU >= 0.8; this does not prove image usefulness or album identity. Node replay timing is not browser/device performance. Private report.json contains per-clip detail.\n`;
    await writeFile(path.join(destination, "summary.md"), sanitized, {
      flag: "wx",
    });
    console.log(
      JSON.stringify(
        {
          ...summary,
          output: "Private report.json and sanitized summary.md written",
        },
        null,
        2,
      ),
    );
    if (
      scores.some((c) => !c.aligned) ||
      (extras.includes("--require-complete") && !summary.baselineReady)
    )
      process.exitCode = 2;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "D02 tool failed");
  process.exitCode = 1;
}
