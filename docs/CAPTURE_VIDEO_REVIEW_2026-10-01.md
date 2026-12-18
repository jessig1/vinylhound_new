# D02 preparation: capture_test_d0 video review

**Type: historical evidence.** Findings describe the revision/date reviewed, not
current task status. Use [the roadmap](ROADMAP.md) for current gates and
[the documentation index](README.md) for current guidance.

Date: 2026-10-01. Review and recommendations only; no detector change or D02
completion is claimed.

## Evidence and limits

Reviewed the supplied private `capture_test_d0.mp4` (4m28.80s, 1056x864),
sampling every five seconds throughout and every second from 2:16 through
2:24, with full-resolution inspection of representative frames. Eight distinct
sleeve designs appear in the samples. This is a different recording from the
September 30 review. Video and extracted frames remain outside the repository.

The screen recording establishes visible outlines, guidance, and a capture
transition. It does not establish the running revision, exact detector inputs,
accepted upload bytes, backend completion, or artist/title accuracy. Code
diagnosis below refers to checkout `ccfaa0b`. No raw `.vhc` or numeric trace was
supplied with this request. Do not feed the UI recording to the detector:
rendered guide lines, outlines, and text would contaminate its inputs.

## Observations

| Approximate time | Visible evidence                                                                                                                                                            | Interpretation                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0:00-0:50        | Sky/photo sleeve is repeatedly held large in view, in two camera positions; sampled UI keeps searching.                                                                     | A sustained presentation is insufficient. Glare and hand placement vary, but the exact rejection stage is unknown.                                     |
| 0:55-2:00        | Orange jar/face sleeve remains unaccepted in samples despite size, angle, and grip changes. At 1:50-1:55 the outline includes substantial background.                       | Rich color alone does not help. Some selected geometry clearly describes more than the sleeve.                                                         |
| 2:10-2:16        | Blind Melon's yellow sleeve receives an outline around its small black inner artwork, with edges ready and instructions to move closer.                                     | The size check describes the inner picture rather than the outer jacket.                                                                               |
| 2:17-2:18        | Outline briefly expands across the scene; at 2:18 the badge says hold steady while the instruction still says move closer.                                                  | Target geometry and feedback disagree across time; UI alone cannot identify the chosen best frame.                                                     |
| 2:19-2:20        | UI says waiting for a new cover / photo captured. The 2:19 green outline encloses the black inner artwork.                                                                  | Confirmed visible capture transition, but wrong outer-jacket localization. Backend recognition is unverified.                                          |
| 2:21-2:24        | Searching resumes after removal, then MF DOOM enters.                                                                                                                       | The subsequent miss is not explained by remaining stuck in waiting throughout this transition. Direct replacement without removal still needs testing. |
| 2:25-3:20        | MF DOOM's MM..FOOD repeatedly remains in searching. At 2:40-2:45 an oversized outline reaches camera boundaries and includes background while the sleeve itself is visible. | Wrong geometry produces misleading move-back advice. Detail-rich artwork does not ensure correct sleeve localization.                                  |
| 3:25-4:20        | Elton John, a dark storefront sleeve, The Book of Mormon, and The Black Crowes remain searching in sampled frames.                                                          | Dark borders, reflections, hands, and scene edges are useful test strata; no exact rejection attribution is justified yet.                             |
| 4:25             | After sleeve removal, an amber outline follows a left-side background region.                                                                                               | Include these negative intervals when measuring wrong targets and false captures separately. An outline alone is not a false capture.                  |

These samples are not a formal recall denominator and do not exclude additional
brief transitions between inspected frames. Album names not clearly established
remain descriptive labels pending maintainer verification.

## Why Blind Melon appears to work

The black picture provides a compact, contrasting rectangle within the yellow
border, largely away from the hands. The observed outline follows that picture.
The code's RGB/luminance edge components and quadrilateral checks plausibly
favor it over the outer jacket. This is an explanation to test on raw inputs,
not evidence that yellow is recognized semantically or that the other albums
are unfamiliar to the identification model.

Score this example on separate axes: capture triggered, outer-jacket target
incorrect, actual stored crop pending inspection, identification unknown. The
black picture might still be identifiable, but that does not validate sleeve
localization. Current `cover-camera.ts` renders the selected corners as the
linked analysis crop; the displayed automatic-upload copy agrees with that
policy. An inner-artwork capture therefore matters beyond the overlay.

## Code-supported failure mechanisms

1. **Proposal generation can miss ordinary handheld sleeves.** In
   `cover-detector.ts`, connected edges must simplify to four corners while
   retaining at least 90% of hull area; every side needs at least 65% edge
   support. Fingers, reflections, similar background colors, or connections
   into scene edges can break that construction. The 320px input can aggravate
   boundary losses. These are plausible mechanisms; traces must establish
   which occurred for each presentation.
2. **Selection rewards size without establishing object membership.** All
   surviving proposals, including rejected ones, are sorted by area. A larger
   malformed region can override a valid sleeve, and other sufficiently large,
   separated regions can veto selection. The intended inner-artwork safeguard
   does not require the competing shapes to belong to the same object. It also
   cannot protect a sleeve whose outer boundary never becomes a proposal.
3. **Intermittent localization can prevent qualification.** Tracking requires
   a 600ms ready interval, resets on detection gaps over 300ms, and restarts for
   corner/fingerprint movement. Alternation between inner artwork, outer sleeve,
   and scene geometry can look like motion. This clip does not prove tracker
   resets caused individual misses, and the observed post-capture removal does
   rearm the scanner.
4. **Guidance can describe a wrong or previous target.** Current outlines and
   checks combine with a reason delayed by 450ms; no target identity binds that
   reason to its geometry. Detail may never have been evaluated despite the UI
   saying checking. Capture, correct localization, and successful identification
   need separate observability.

## Recommended D02 additions

Keep D02 focused on a reproducible baseline and tools. The roadmap's later
selection, guidance, tracking, and detector changes remain separate experiments.

1. **Use Blind Melon as a wrong-crop regression case.** Label outer sleeve and
   inner artwork separately. Record both capture-trigger success and outer
   boundary failure; never let a higher capture count hide inner crops. Include
   other bordered covers so the test does not memorize this artwork.
2. **Collect matched presentations that isolate causes.** Preserve the existing
   minimum of 20 eligible presentations across 10 covers and two sessions,
   10 direct replacements, 10 held-cover sequences, and two negative minutes.
   Pair the same covers against plain and cluttered backgrounds, with lower-edge
   support versus side grips, and with diffuse light versus glare. Include
   Blind Melon and MM..FOOD as contrasting cases. Retain challenging intervals
   with separate denominators. Test direct replacement without an empty view,
   removal/reintroduction, and prolonged holds separately.
3. **Record exact inputs and truthful labels.** Export D01's trace and `.vhc`
   together, recording configuration, device, session, and frame IDs. Label
   sleeve visibility, visible corners, actual image-boundary clipping, hands,
   inner artwork, distractors, and the first usable presentation time. Missing
   corners stay unknown. Obtain maintainer verification; screen-review estimates
   are not ground truth. Start early enough to include entry and settling, and
   verify the recorder retained the event before scoring it. The 16 MiB cap can
   stop recording before the nominal 15-second limit.
4. **Make replay preserve temporal state.** Run production detector/tracker code
   on recorded timestamps with explicit dropped/pending/ignored inputs and
   capture-delivery transitions. Begin clips from a known searching state with
   sufficient pre-roll, or supply an explicit supported state reconstruction;
   initializing a fresh tracker in a mid-wait recording is not equivalent.
   Do not concatenate unrelated clips as continuous footage. Check frame IDs,
   selection, resets, frozen best frame, and capture events against a live trace.
5. **Report where the sleeve is first lost.** For each presentation, distinguish
   no correct proposal, correct proposal rejected, wrong proposal selected,
   disjoint veto, qualification reset, capture/encoding failure, wrong crop,
   and upload/identification failure. Report proposal and target recall,
   correct captures/presentations, wrong crops, false captures/negative minutes,
   duplicates, replacements, misses, and latency among successes. Give measured
   counts by cover/condition, not adjacent-frame pseudo-replications. Report
   component-trace truncation where it limits early-stage attribution.
6. **Keep resolution and identification evidence separate.** D01 exports only
   resized detector inputs. They cannot support a fair 320-versus-640px study
   or establish artist/title accuracy. Collect consented native camera sources
   separately for those future comparisons, and retain original/crop lineage.
   Reserve different covers, sessions, and backgrounds for final evaluation.

The D02 report should end with a ranked loss breakdown that selects the next
experiment. If valid sleeve proposals routinely lose selection, prioritize
D04's guide overlap, boundary evidence, persistence, and same-object containment
rules. If sleeves rarely become proposals, selection alone cannot solve the
problem; use that evidence in D07's contour/line comparison. OpenCV provides
[contour, polygon approximation, and hull operations](https://docs.opencv.org/4.13.0/d3/dc0/group__imgproc__shape.html),
but those primitives are not evidence of album detection accuracy. Keep learned
sleeve localization conditional on the planned comparison and data requirements.

D05 should bind guidance to the actual target and distinguish unavailable checks;
D06 should evaluate brief-gap continuity without bridging different sleeves.
Avoid globally lowering thresholds or shortening hold time before measuring
wrong-object and inner-artwork captures. A manual full-frame scan can separately
test identification and upload health; it cannot validate automatic localization.

## Decision

Use this clip as qualitative development evidence and the basis for paired D02
recordings. Blind Melon demonstrates a functioning capture trigger with an
incorrect boundary, not a validated exception to the localization failures.
D02 remains open pending private raw recordings, verified labels, replay, and
baseline scoring. Public automatic capture remains default-off. No runtime,
model, contract, provider, or rollout change was made by this review.
