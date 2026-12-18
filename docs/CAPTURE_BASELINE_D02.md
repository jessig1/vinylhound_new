# P5.1-D02: private labeling and replay baseline

**Type: guide.** See the [documentation index](README.md) for related tasks.

Date: 2026-10-01. Status: **tooling implemented; physical baseline pending**.
The detector, tracker, thresholds, upload policy, and public default-off setting
are unchanged. The October 1 video supplies qualitative regression cases, not
raw detector inputs or verified ground truth.

## Current evidence

| Requirement               | Evidence/status                                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Private raw recordings    | No `.vhc` / trace exports found in the supplied context or local Downloads/Videos search                                                        |
| Verified physical labels  | Pending maintainer recordings and verification                                                                                                  |
| Development corpus        | 0 scored physical presentations; 20 eligible / 10 covers / 2 sessions required                                                                  |
| Sequence/negative corpus  | 0 scored physical direct replacements, held sequences, or negative minutes; targets 10 / 10 / 2 minutes                                         |
| Production replay         | Implemented; uses the actual detector and tracker with recorded sample timestamps and capture lifecycle events                                  |
| Browser alignment         | Chromium 151.0.7922.34: two synthetic captures, no held-cover duplicate, removal/reintroduction, matching detector/tracker/frozen-frame lineage |
| Determinism               | Repeated synthetic replay produces identical decision signatures; timing is excluded from the signature                                         |
| Labeling and command flow | Offline polygon editing, default-unverified labels, PNG extraction, init/replay/report commands verified in browser smoke                       |
| D02 completion / rollout  | Pending; synthetic fixtures do not count toward the physical corpus or release gates                                                            |

The development baseline must identify where real sleeves are lost before D03
or detector-policy changes. In particular, label Blind Melon's **outer yellow
jacket and inner black picture separately**. A shutter trigger on the inner
picture is not an outer-sleeve success. Include MF DOOM's oversized scene outline,
dark/glossy sleeves, fingers, backlighting, and wall rectangles.

## Collect and initialize a clip

Follow [D01's recording guide](CAPTURE_DIAGNOSTICS_D01.md). Start recording with
an empty camera view and wait for a searching state before presenting the sleeve.
Then present, hold, remove or directly replace it. Export the trace and raw file
to a private directory. The `.vhc` contains its matching numeric manifest; D02
uses that embedded manifest to avoid accidentally pairing different exports.

The recorder stops at 15 seconds or its earlier byte/event limits. At 320x240,
16 MiB allows about 54 frames, roughly eight seconds at the usual sample rate.
Check that the desired event was retained and collect multiple short clips.
Do not treat a recording that stopped before capture completion as a miss.
D01 recording is not a dry run: normal accepted captures still enter uploads.

From the repository, with an existing private parent directory:

```powershell
npm run capture:d02 -- init C:\private\capture-frames.vhc C:\private\trial-01
```

The output directory must be new and outside this checkout, including through
junctions. The command validates the bounded container and frame/event links,
copies the original to `capture.vhc`, and creates unannotated PNGs, `trace.json`,
`labels.json`, `label.html`, and a one-clip `corpus.json`. Existing directories
are refused. No recording is uploaded, and no provider is called.

Open `label.html` directly in a browser. It has no server or network dependency.
Select a frame, click visible perimeter points in order, and assign the polygon
to the outer sleeve or inner artwork. The previous frame's geometry can be
explicitly copied for review, but is never interpolated automatically. Inspect
every copied frame. Set clipping and hand occlusion separately. Missing corners
remain null; only enter genuinely visible corners in clockwise top-left-first
order. An uncertain sleeve region stays null rather than being guessed.

Download the edited `labels.json` and save it over **the private initialized
labels file**. Browser download defaults may otherwise leave the replay using
the old draft. Use the file picker to resume from saved edits. Changes to frame
labels clear verification. The CLI is the authoritative schema validator.

## Describe presentations and verify labels

Edit the JSON metadata in the page or a text editor:

- Set stable `sessionId`, `device`, and `background`; use `source: "physical_camera"`
  only for real camera inputs. Synthetic fixtures have their own source value.
- Set `consented: true` only for consented private evaluation. Set `verifiedBy`
  to the maintainer's identifier only after reviewing all labels and intervals.
- Each frame has `visibility` (`visible`, `absent`, or `unknown`), an optional
  convex visible sleeve region, zero or more inner-artwork regions, four nullable
  `visibleCorners`, and nullable `clipped` / `handOcclusion` flags. Visible frames
  require explicit clipping and hand-occlusion values. Unknown geometry remains
  unscored; it does not become a negative example.
- Presentation endpoints are inclusive retained frame IDs. `eligibleFromFrameId`
  is the first usable frame, not the capture time. Keep challenging presentations
  and tag conditions instead of silently excluding difficult covers.
- A direct replacement names the immediately preceding presentation in the same
  clip without a no-album interval; removal/reintroduction is different. Set
  `heldSequence` only for a deliberate prolonged hold and inspect duplicates.
- Negative intervals contain only explicitly absent frames and condition tags.
  Intervals must not overlap. Entry/exit frames can remain outside scored intervals.

Example presentation shape (replace IDs with the actual private frame IDs):

```json
{
  "id": "presentation-01",
  "coverId": "cover-01",
  "startFrameId": 8,
  "endFrameId": 25,
  "eligibility": "eligible",
  "eligibleFromFrameId": 10,
  "heldSequence": true,
  "directReplacementOf": null,
  "tags": ["yellow-border", "side-grip", "clutter"]
}
```

A negative interval has `startFrameId`, `endFrameId`, and a nonempty `tags`
array. Keep every recording and label outside git. Share only the reviewed
sanitized summary. Reserve different covers, sessions, and backgrounds for the
locked final evaluation; this runner accepts development corpora only.

## Replay one clip or a corpus

The initialized `corpus.json` is runnable immediately as a draft. For multiple
clips, create a private corpus file with their paths relative to that file:

```json
{
  "format": "vinylhound-capture-corpus-v1",
  "datasetVersion": "webcam-development-01",
  "split": "development",
  "clips": [
    { "recording": "trial-01/capture.vhc", "labels": "trial-01/labels.json" },
    { "recording": "trial-02/capture.vhc", "labels": "trial-02/labels.json" }
  ]
}
```

```powershell
npm run capture:d02 -- replay C:\private\corpus.json C:\private\baseline-01
```

The report directory must also be new and outside the checkout. `report.json`
contains private per-presentation/per-frame attribution, crop classes, negatives,
gaps, rejections, timing, alignment differences, and corpus readiness. It records
input/label hashes, code hash, git revision/dirty state, runtime, operator-entered
recording revisions, and a deterministic replay signature. `summary.md` contains
only revision and aggregate metrics suitable for review before adding to docs.
Duplicate export hashes or recording start identities cannot inflate the corpus.

Exit code 1 means malformed input or an operational failure. Exit code 2 means
replay alignment failed, or `--require-complete` was supplied but the corpus is
incomplete. A successful draft invocation does not mean D02 is complete.

## Scoring and interpretation

- **Temporal alignment:** detection replays every recorded decision. Tracking
  begins after the first recorded searching state with no best/capture frame;
  earlier history and that anchor frame are excluded from sequence scoring.
  Each subsequent tracker result is compared with the live trace. Captured
  state advances only at the recorded delivery event for the matching frozen
  frame. A mismatched version, selection, reset, or delivery makes the clip
  unscorable. This is a baseline verifier, not yet a counterfactual simulator
  for a changed detector with a different capture/encoding schedule.
- **Loss attribution:** count absent correct proposals, assessment rejections,
  wrong selection, disjoint vetoes, ready targets, tracker resets, rejected or
  pending captures, and wrong crops separately. The presentation summary names
  the next unsuccessful stage after its furthest observed progress; per-frame
  outcomes retain intermittent failures. It is not a proven causal diagnosis.
- **Geometry:** polygon IoU >= 0.8 against the labeled sleeve defines a correct
  development localization. Matching only a labeled inner region is a separate
  failure. This criterion does not certify four corners, crop usefulness, focus,
  album identity, or pressing. Full source/crop identification remains P5.3 work.
- **Denominators:** verified, aligned physical clips alone count toward 20
  eligible presentations / 10 covers / 2 sessions / 10 replacements / 10 holds /
  120,000 observed negative milliseconds. Unverified labels, missing geometry,
  intervals touching pre-anchor history, incomplete input decisions, and pending
  captures are reported as unscored. Eligible and challenging counts stay separate.
  Negative gaps over 300ms are excluded from observed duration and reported via
  elapsed duration and maximum gap. Adjacent frames are not independent trials.
- **Capture lineage:** trigger and frozen source must belong to the presentation;
  the source must not precede its first eligible frame. Count duplicates even
  when both crops localize correctly. Capture delivery means the local photo
  callback completed, not successful upload or backend identification.
- **Latency:** measure sample-time to trigger from the first eligible frame,
  among correct successes only; report misses separately. Node detector timing
  and recorded browser detector timing are separate. Neither includes full
  backend latency, and replay is not physical-device performance evidence.

D01 exports are 320px detector inputs. Do not upscale them to claim a fair
higher-resolution comparison. No public API, job contract, canonical persistence,
provider, or detector policy changes are introduced by these private tools.

## Verification and next step

Verification on 2026-10-01: `npm run check` passed (52 files, 510 tests,
including 16 D02 tests); all workspace builds passed. The final synthetic
Chromium check passed with two aligned captures, stable replay signatures,
offline label-page operations, and successful init/replay commands. Two
pre-existing detector-file formatting failures were corrected without behavior
changes. Existing lockfile and generated development route declarations were
preserved.

```powershell
npm run check
node --import tsx scripts/capture/verify-d02.ts
```

The focused suite covers deterministic frozen-frame replay, inner-artwork crops,
pending/ignored inputs, detection gaps, unknown initial state, altered selection,
incomplete capture, missing labels, malformed containers, geometry, negatives,
false captures, duplicates, eligibility timing, false replacement labels,
delivery lineage, and private output refusal. The browser script exercises the
real camera controller/worker and full offline labeling/CLI flow using generated
frames, then removes only its own temporary directory.

Next: collect and maintainer-verify the real D01 corpus, run this baseline, and
replace the pending physical counts above with a reviewed sanitized report.
Use the ranked real loss breakdown to choose the next planned iteration. Do not
mark D02 complete from passing synthetic tests or the supplied UI videos.
