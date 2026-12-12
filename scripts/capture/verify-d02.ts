/** Browser -> bounded D01 export -> private labeling -> production replay -> scoring. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { readRecording, repositoryRoot } from "./recording.ts";
import { blankLabels, validateLabels } from "./labels.ts";
import { replayRecording } from "./replay.ts";
import { scoreReplay, summarizeCorpus } from "./score.ts";

const root = repositoryRoot;
const cameraPath = "apps/web/src/app/scan/camera/";
const worker = (
  await build({
    absWorkingDir: root,
    entryPoints: [cameraPath + "cover-detector.worker.ts"],
    bundle: true,
    write: false,
    format: "esm",
  })
).outputFiles[0].text;
const client = (
  await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: "esm",
    stdin: {
      resolveDir: root,
      contents: `
import { CoverCamera } from './${cameraPath}cover-camera.ts';
import { CaptureDiagnostics } from './${cameraPath}capture-diagnostics.ts';
window.run = async () => {
  const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(320,240); let cover=false,photos=0,error=false;
  function paint(){for(let y=0;y<240;y++)for(let x=0;x<320;x++){
    const inside=cover&&x>=80&&x<=240&&y>=40&&y<=200;
    const value=inside?150+(x*13+y*7)%50:15;
    pixels.data.set([value,value,value,255],(y*320+x)*4);
  }ctx.putImageData(pixels,0,0)}
  paint();const stream=canvas.captureStream(30),video=document.querySelector('video');
  video.srcObject=stream;await video.play();const painter=setInterval(paint,30);
  const recorder=new CaptureDiagnostics(true,'synthetic-browser-d02');
  const camera=new CoverCamera(video,()=>{},()=>photos++,()=>error=true,()=>true);
  camera.setDiagnostics(recorder);camera.start();
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const waitForCapture=async count=>{const until=performance.now()+5000;while(photos<count&&!error&&recorder.active&&performance.now()<until)await delay(30);if(photos!==count||error)throw Error('Synthetic capture did not complete')};
  try {
    await delay(650);cover=true;await waitForCapture(1);
    await delay(650);if(photos!==1)throw Error('Duplicate held-cover capture');
    cover=false;await delay(800);cover=true;await waitForCapture(2);
    camera.stop();const blob=recorder.rawBlob();
    const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob)});
    return {base64,photos,error};
  } finally {camera.stop();recorder.discard();clearInterval(painter);stream.getTracks().forEach(t=>t.stop())}
};`,
    },
  })
).outputFiles[0].text;
const server = createServer((req, res) => {
  res.setHeader(
    "Content-Type",
    req.url === "/" ? "text/html" : "text/javascript",
  );
  res.end(
    req.url === "/client.js"
      ? client
      : req.url === "/cover-detector.worker.ts"
        ? worker
        : '<canvas width="320" height="240"></canvas><video muted playsinline></video><script type="module" src="/client.js"></script>',
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const temp = await mkdtemp(path.join(tmpdir(), "vh-d02-browser-"));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const address = server.address();
  assert(address && typeof address !== "string");
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.waitForFunction(
    () =>
      typeof (globalThis as unknown as { run?: unknown }).run === "function",
  );
  const exported = await page.evaluate(() =>
    (
      globalThis as unknown as {
        run: () => Promise<{ base64: string; photos: number; error: boolean }>;
      }
    ).run(),
  );
  assert.equal(exported.photos, 2);
  assert.equal(exported.error, false);
  const file = path.join(temp, "synthetic.vhc");
  await writeFile(file, Buffer.from(exported.base64, "base64"));
  const recording = await readRecording(file);
  const labels = blankLabels(recording, "synthetic-browser");
  Object.assign(labels, {
    sessionId: "synthetic",
    device: "headless-chromium",
    background: "generated",
    source: "synthetic",
    consented: true,
    verifiedBy: "synthetic-generator",
  });
  for (const f of labels.frames) {
    const pixels = recording.frames.get(f.id)!.pixels;
    const cover = pixels[(120 * 320 + 160) * 4] > 100;
    f.visibility = cover ? "visible" : "absent";
    if (cover) {
      f.sleeve = [
        { x: 0.25, y: 1 / 6 },
        { x: 0.75, y: 1 / 6 },
        { x: 0.75, y: 5 / 6 },
        { x: 0.25, y: 5 / 6 },
      ];
      f.clipped = false;
      f.handOcclusion = false;
      const prior = labels.presentations.at(-1);
      if (
        prior &&
        labels.frames.findIndex((row) => row.id === prior.endFrameId) ===
          labels.frames.indexOf(f) - 1
      )
        prior.endFrameId = f.id;
      else
        labels.presentations.push({
          id: `p${labels.presentations.length + 1}`,
          coverId: "generated-cover",
          startFrameId: f.id,
          endFrameId: f.id,
          eligibleFromFrameId: f.id,
          eligibility: "eligible",
          heldSequence: false,
          directReplacementOf: null,
          tags: ["synthetic"],
        });
    }
  }
  const replay = replayRecording(recording);
  assert.equal(replay.aligned, true, JSON.stringify(replay.differences));
  assert.equal(replayRecording(recording).signature, replay.signature);
  const score = scoreReplay(
    recording,
    validateLabels(labels, recording),
    replay,
  );
  assert.equal(score.summary.eligibleCaptured, 2);
  assert.equal(
    score.presentations.reduce((sum, p) => sum + p.duplicates, 0),
    0,
  );
  assert.equal(summarizeCorpus([score]).baselineReady, false);
  const cli = (args: string[]) =>
    execFileSync(
      process.execPath,
      ["--import", "tsx", path.join(root, "scripts/capture/run.ts"), ...args],
      { cwd: root, encoding: "utf8", stdio: "pipe" },
    );
  const prepared = path.join(temp, "prepared");
  cli(["init", file, prepared]);
  const draft = JSON.parse(
    await readFile(path.join(prepared, "labels.json"), "utf8"),
  );
  assert.equal(draft.verifiedBy, null);
  assert.equal(draft.consented, false);
  const network: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) network.push(request.url());
  });
  await page.goto(pathToFileURL(path.join(prepared, "label.html")).href);
  await page.waitForFunction(
    () => (document.querySelector("canvas")?.width ?? 0) === 320,
  );
  await page.locator("#absent").click();
  assert.equal(
    JSON.parse(await page.locator("#json").inputValue()).frames[0].visibility,
    "absent",
  );
  await page.locator("#next").click();
  await page.locator("#canvas").click({ position: { x: 200, y: 150 } });
  await page.locator("#canvas").click({ position: { x: 600, y: 150 } });
  await page.locator("#canvas").click({ position: { x: 600, y: 450 } });
  await page.locator("#canvas").click({ position: { x: 200, y: 450 } });
  await page.locator("#outer").click();
  assert.equal(
    JSON.parse(await page.locator("#json").inputValue()).frames[1].sleeve
      .length,
    4,
  );
  assert.equal(network.length, 0);
  await writeFile(path.join(prepared, "labels.json"), JSON.stringify(labels));
  cli([
    "replay",
    path.join(prepared, "corpus.json"),
    path.join(temp, "report"),
  ]);
  const report = JSON.parse(
    await readFile(path.join(temp, "report/report.json"), "utf8"),
  );
  assert.equal(report.clips[0].summary.eligibleCaptured, 2);
  assert.equal(report.summary.counts.eligiblePresentations, 0);
  assert.throws(() => cli(["init", file, prepared]));
  console.log(
    JSON.stringify(
      {
        browser: await browser.version(),
        captures: exported.photos,
        replayAligned: replay.aligned,
        stableSignature: true,
        correctSyntheticCaptures: score.summary.eligibleCaptured,
        privateLabelPage: "passed",
        cli: "passed",
        physicalBaseline: "pending",
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  // Only remove the directory created above, after checking its resolved parent.
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(tmpdir()));
  assert(path.basename(temp).startsWith("vh-d02-browser-"));
  await rm(temp, { recursive: true, force: true });
}
