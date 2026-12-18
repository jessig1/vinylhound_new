# Capture replay root-cause analysis: 2026-12-12

**Type: historical evidence.** Findings describe the revision/date reviewed, not
current task status. Use [the roadmap](ROADMAP.md) for current gates and
[the documentation index](README.md) for current guidance.

Status: exploratory evidence behind
[ADR-0034](decisions/0034-manual-first-capture-and-detector-resequencing.md).
It is not P5.1-D02's labeled baseline and not a
[gate result](CAPTURE_GATE_EVALUATION.md). Private recordings and frames remain
outside the repository.

## Question

Automatic capture rarely produced a scan in webcam trials, while still photos
analyzed well. Does the failure come from detecting the album, cropping it,
or analyzing it?

## Inputs and method

- **Recordings.** The three private screen recordings already reviewed in
  [the 2026-09-30 review](CAPTURE_VIDEO_REVIEW_2026-09-30.md) and
  [the 2026-10-01 review](CAPTURE_VIDEO_REVIEW_2026-10-01.md). They run 81 s
  (2026-09-29), 4m06s (09-30), and 4m29s (10-01), all with candidate mode on.
- **Live-outcome census.** Every frame at 0.25 s spacing (2,385 frames in
  total) was classified by the capture-state badge. A pill-shaped `#277354`
  region means qualifying or capturing; `#895017` means waiting. Each
  non-searching interval was checked visually. Single-frame brown matches
  from scene content were false positives and are excluded.
- **Detector replay.** 15 frames show a sleeve presented steadily: 9 from
  10-01, 4 from 09-30, and 2 from 09-29. For each frame:
  - The 4:3 viewfinder was cut from the recording.
  - The guide box, state badge, and outline overlays were masked and filled
    by diffusion inpainting.
  - The result was drawn to 320x240 with canvas `drawImage`, which is the
    production detector's input size and path.
  - The sleeve's corners were annotated by hand, to about ±2% of the frame.

  The unchanged production `detectCover` gave each frame's verdict. A copy of
  its internals produced the stage diagnostics below; on all 15 frames it
  returned the same verdict as `detectCover`.

- **Analysis outcomes.** A read-only query of the local development database
  listed camera-sourced scans, their analysis dimensions, and their top
  candidates.

## Limits

The 09-30 review cautioned against treating screen recordings as raw camera
input. Inpainting removes overlay edges, but the following limits remain:

- The recordings' compression and the preview's ~1.4x downscale remain.
- The annotations are approximate.
- The frames come from one person, one webcam, and two rooms.

These results explain mechanisms. They are not recall estimates, and D02's
raw `.vhc` corpus is still required for detector comparisons.

## Findings

### 1. Detection fails; the only captures were wrong crops

| Recording          | Albums presented | Automatic captures | What was captured              |
| ------------------ | ---------------: | -----------------: | ------------------------------ |
| 2026-09-29 (81 s)  |   5 (3 distinct) |                  1 | Blind Melon's dark inner panel |
| 2026-09-30 (4m06s) |                6 |                  0 | —                              |
| 2026-10-01 (4m29s) |                8 |                  1 | Blind Melon's dark inner panel |

That is 19 presentations of 8 distinct albums in 596 seconds, with no correct
sleeve capture. Steady, centered presentations of MF DOOM and the sky-cover
album lasted 50–70 seconds without one. The 10-01 capture happened after
commit `a33dc98`, whose larger-sleeve veto was intended to block inner-panel
crops. Because the largest proposal wins, the capture shows that no sleeve
proposal existed in those frames. The sleeve's lower edge reached the frame
boundary, which is the likely reason, but raw-input traces are needed to
confirm it.

### 2. Mechanism: the sleeve's edge merges with everything it touches

The detector flood-fills connected edge pixels and takes each component's
convex hull ([cover-detector.ts](../apps/web/src/app/scan/camera/cover-detector.ts)).

| Measurement (15 frames)                                                | Result                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Production verdict                                                     | 0 ready; 9 searching (no surviving proposal); 6 clipped                          |
| Overlap of the selected "clipped" outline with the sleeve (IoU)        | 0.31–0.61                                                                        |
| True sleeve edge visible on all four sides (adaptive threshold, ±4 px) | 13/15 (10/15 at the fixed threshold of 100)                                      |
| Sleeve's edge component reaches the frame border                       | 15/15 at both thresholds                                                         |
| That component's hull ÷ sleeve area (adaptive)                         | 1.13–3.55, median 2.46                                                           |
| Share of that component's pixels more than 6 px outside the sleeve     | 0.09–0.60, median 0.39                                                           |
| Oracle: keep only edges inside the sleeve plus 5 px                    | Outline IoU 0.92–0.97 in 10/15; ready 5, weak boundary 5, clipped 1, searching 4 |
| Oracle: keep only a ±5 px band around the true outline                 | Ready 5, weak boundary 2, searching 8; fingers split the outline                 |

The edge is usually visible. Segmentation is what fails: fingers, arms,
clothing, the face, and wall objects join the sleeve's edge component. When
the merged hull is not a quadrilateral, the sleeve yields no proposal. When
it is, the result is a giant clipped proposal that wins on area and shows
"Move back until all four corners are visible." The 09-30 review also saw
wall frames, a calendar, and windows win instead.

Removing the background is not enough on its own. Half of the localized
sleeves still fail the four-side support gate where fingers cover an edge,
and that is how people hold records. This is why ADR-0034 stops geometric
selection work (D04), which cannot recover a sleeve that was never proposed.

The [D01 diagnostics](CAPTURE_DIAGNOSTICS_D01.md) on raw inputs should show
the same `notQuad` and border-touch pattern; D02 must confirm that.

#### Per-frame detail

The "Fewest visible side" column is the weakest of the four sides at the
adaptive threshold.

| Frame (recording @ s) | Production verdict (IoU) | Fewest visible side | Border | Hull ÷ sleeve | Exterior removed (IoU) |
| --------------------- | ------------------------ | ------------------: | ------ | ------------: | ---------------------- |
| 10-01 @ 25            | searching                |                0.87 | yes    |          2.46 | searching              |
| 10-01 @ 49            | clipped (0.55)           |                0.87 | yes    |          1.94 | weak boundary (0.92)   |
| 10-01 @ 103           | searching                |                0.95 | yes    |          2.52 | ready (0.96)           |
| 10-01 @ 175           | searching                |                0.54 | yes    |          1.82 | weak boundary (0.97)   |
| 10-01 @ 193           | searching                |                1.00 | yes    |          2.69 | weak boundary (0.94)   |
| 10-01 @ 211           | searching                |                0.97 | yes    |          2.06 | ready (0.95)           |
| 10-01 @ 229           | clipped (0.37)           |                1.00 | yes    |          2.80 | ready (0.95)           |
| 10-01 @ 241           | clipped (0.31)           |                0.90 | yes    |          3.55 | ready (0.94)           |
| 10-01 @ 259           | searching                |                0.82 | yes    |          2.58 | searching              |
| 09-30 @ 50            | clipped (0.34)           |                0.87 | yes    |          3.13 | ready (0.95)           |
| 09-30 @ 115           | searching                |                0.74 | yes    |          1.13 | searching              |
| 09-30 @ 135           | searching                |                0.90 | yes    |          2.42 | weak boundary (0.96)   |
| 09-30 @ 190           | searching                |                0.54 | yes    |          2.40 | weak boundary (0.93)   |
| 09-29 @ 28            | clipped (0.61)           |                0.69 | yes    |          1.66 | clipped (0.64)         |
| 09-29 @ 52            | clipped (0.43)           |                0.82 | yes    |          2.48 | searching              |

The 09-29 @ 28 sleeve really was clipped by the frame, so "clipped" is
correct there.

### 3. Analysis is not the bottleneck

The local database holds six camera-sourced analyses:

- Four used uncropped 1280x960 webcam frames that included the person and
  the room.
- Two used 512x512 crops of Blind Melon's inner panel.

All six returned a top candidate with confidence of at least 0.90. Five
identified automatically. One went to review only because its confidence,
0.90, sits at the review threshold. Five of the six are the same album, whose
name is printed on the cover, so this is consistent with still photos
analyzing well but does not measure accuracy. P5.3's paired
full-frame/crop comparison remains the test.

### 4. Usability problems in the recordings

- The manual "Capture photo" button sat below the visible viewport in every
  sampled frame. There was no keyboard shutter, and the user's hands were full.
- The guide box was 4:3, but sleeves are square.
- In the 10-01 capture, the badge read "Hold steady" with every check green
  while the instruction said "Move closer". The guidance debounce lagged the
  state.

## Consequences

ADR-0034 records the decisions:

- a manual-first shutter, with burst sharpest-frame selection;
- passive confirmation and an undo window before analysis;
- outlines shown only for verified candidates;
- no further geometric tuning; and
- a bounded D07/D08a comparison on D02's corpus.

The [detection subplan](roadmap/p5.1-album-detection-iterations.md) carries
the re-sequenced tasks.
