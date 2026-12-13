# ADR-0034: Manual-first camera capture; stop tuning geometric detection

- Status: accepted (maintainer, 2026-12-12). Amends ADR-0032; ADR-0033 is unchanged.
- Date: 2026-12-12

## Context

Three private webcam screen recordings (2026-09-29, 09-30, and 10-01) presented
19 sleeves of 8 distinct albums over about ten minutes with candidate mode on.
A badge-color census of every quarter-second frame found two automatic
captures. Both captured Blind Melon's dark inner artwork panel, not the sleeve.
The September 30 recording, made after the layered-guidance revision, has no
capture in four minutes. The earlier
[September 30](../CAPTURE_VIDEO_REVIEW_2026-09-30.md) and
[October 1](../CAPTURE_VIDEO_REVIEW_2026-10-01.md) reviews reached the same
qualitative result.

A follow-up replay with the UI overlays removed
([2026-12-12 replay](../CAPTURE_REPLAY_RCA_2026-12-12.md)) ran the production
detector on 15 hand-annotated frames. Its copy of the detector's internals
reached the same verdict as the production detector on all 15 frames.

- The true sleeve boundary had edge evidence on all four sides in 13 frames.
- In all 15 frames, that boundary joined one edge component with hands, arms,
  clothing, and background, and the component reached the frame border. Its
  hull covered 1.1–3.6 times the sleeve's area (median 2.5).
- Removing everything outside the annotated sleeve localized it closely
  (IoU 0.92–0.97 in 10 frames). Even then, only 5 frames reached "ready";
  5 more failed the four-side support gate because fingers covered edges.
- Wall frames, a calendar, and windows received tentative outlines, and
  move-back advice was shown while the sleeve was fully visible.

Selection repair cannot recover a sleeve that is never proposed. Relaxing
support admits wall rectangles. Geometry cannot distinguish an album from a
picture frame; ADR-0032 already says so.

Analysis did not fail. All six camera-sourced analyses in the local
development database returned a top candidate with confidence of at least 0.90.
Four were uncropped 1280x960 webcam frames that included the person and the
room. That sample is small and dominated by one cover; it does not replace
P5.3's paired comparison.

Meanwhile, the public default (`CAPTURE_CANDIDATE_MODE_ENABLED=false`) offers
a small secondary shutter below the viewfinder. In every sampled recording
frame, that shutter sat below the visible viewport. There is no keyboard
shutter, and there is no way to undo a capture before analysis is billed.

## Decision

1. **The live camera is manual-first in every mode.**
   - A large shutter button sits on the viewfinder. Space triggers it, except
     while focus is in a text field or on another control.
   - Each press samples a short burst (four frames about 80 ms apart). It
     keeps the frame whose central region has the highest Laplacian variance,
     because the press itself often shakes a phone.
   - The full frame is uploaded without a crop, using ADR-0033's no-crop path.
   - The guide is square, because sleeves are square.
2. **Every camera capture gets passive confirmation and an undo window.**
   Manual and automatic captures alike get:
   - a brief flash, a vibration where supported, and a status announcement;
   - a last-capture thumbnail and an Undo button for five seconds.

   Upload starts immediately. Submission, which queues billable analysis,
   waits until the window ends. Undo removes the record and cancels its
   unsubmitted scan. Finish scanning ends every open window so review is not
   delayed. File uploads are unaffected. A per-album confirmation tap is not
   required: on a webcam, both of the user's hands are usually on the record.

3. **Candidate mode stays experimental and default-off, with honest feedback.**
   - An outline and hold-steady progress appear only for a candidate that has
     passed the boundary, framing, and detail checks.
   - Tentative outlines, the per-check list, and geometric advice (move closer
     or back, center, tilt, edge contrast) are no longer shown. The replay
     showed they describe wall objects and hand/background blobs.
   - The D01 development diagnostics remain the way to inspect rejections.
4. **Stop tuning geometric heuristics.** In the
   [P5.1 detection subplan](../roadmap/p5.1-album-detection-iterations.md):
   - D04 (geometric target selection) is dropped.
   - D05 (guidance) and D06 (tracking) run on the detector chosen by D07/D08,
     not on the current geometry.
   - D02's raw corpus remains required. D07 (OpenCV) and D08a then run as one
     bounded comparison on it.
   - D08a's first candidate is an existing pretrained image–text model used
     zero-shot, so no training is involved. It asks two questions: is a record
     sleeve presented, and has the presentation changed since the last capture?
     Its license, download size, and on-phone latency must be measured before
     any integration.
   - A full-frame automatic path driven by such a model still requires D09's
     decision and an ADR-0033 revision.
5. **Deferred: a "no album visible" analysis outcome.** This would auto-dismiss
   accidental captures. It needs its own contract version, fixtures, and
   prompt version, so it is not part of this decision's implementation.

## Consequences

- With the public default configuration, users can capture many albums in one
  session with one press each, and no backend or contract change is needed.
  Analysis begins up to five seconds later than before.
- The burst adds about a quarter second between the press and the frozen frame.
  It holds at most two full-size snapshots at once and releases candidate-mode
  frames first, preserving ADR-0032's bound.
- The Space shortcut is ignored with modifiers, on key repeat, and when focus
  is on an interactive element. That last case avoids double activation when
  the shutter button itself has focus.
- Undo cancels the scan before analysis is queued. Like any canceled scan,
  its private source objects stay stored until account deletion; the cancel
  endpoint deletes no objects, and abandoned-scan cleanup covers only
  `awaiting_upload` scans. Deleting the objects of an undone, never-submitted
  capture is a follow-up privacy improvement.
- An outline is no longer guidance; it appears only when an automatic capture
  is imminent. Users of the experimental mode lose distance and clipping
  advice, which the replay showed was usually wrong.
- Automatic capture's release gates in
  [CAPTURE_GATE_EVALUATION.md](../CAPTURE_GATE_EVALUATION.md) are unchanged.
  This decision improves the manual recovery path, which those gates require.
  It does not establish automatic-capture reliability.
