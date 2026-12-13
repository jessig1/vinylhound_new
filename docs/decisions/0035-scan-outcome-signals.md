# ADR-0035: Scan outcome signals and accuracy views

- Status: accepted (maintainer, 2026-12-12)
- Date: 2026-12-12

## Context

The maintainer wants to know whether each identification was right, what the
right answer was when it was not, and which capture and analysis conditions
produce misses. That evidence should support a later decision about
improving or training capture and identification models. It must be
possible to correlate an outcome with the analyzed image without depending
on keeping the pixels.

Much of the signal already exists:

- `scan_confirmations` records the selected AI candidate, if any, and a
  snapshot of the artist and title the user saved (`reviewed_release`).
- `scan_candidates` records each candidate's rank and confidence.
- `scan_attempts` records the model, prompt version, and duration.

The review page selects the rank-1 candidate by default. Attaching a
MusicBrainz release keeps the selected candidate; editing the artist or title
keeps the candidate but changes what is saved; "Enter manually" clears the
selection.

The app has no operator role. Its privacy notice describes using images for
identification only.

## Decision

1. **Labels are derived from confirmations at read time.** There is no
   explicit verdict control and no new table. Names are compared after
   normalization: Unicode compatibility decomposition, diacritics removed,
   lowercase, `&` read as "and", punctuation removed, spaces collapsed, and a
   leading "the" dropped.

   | Label           | Meaning                                                                                   |
   | --------------- | ----------------------------------------------------------------------------------------- |
   | `matched`       | The rank-1 candidate was saved, and its normalized artist and title equal what was saved. |
   | `near_miss`     | A rank-2 or rank-3 candidate was saved with equal names.                                  |
   | `corrected`     | A candidate was selected, but the saved artist or title differs.                          |
   | `missed`        | Candidates existed but none was selected (manual entry).                                  |
   | `no_candidates` | The AI returned no candidates.                                                            |

   Labels concern artist and title (the release concept), never a pressing.
   For every label other than `matched`, the saved artist and title are the
   correct answer.

   Unconfirmed scans are not labeled. They are counted by disposition:
   - awaiting review;
   - dismissed after a result;
   - discarded before analysis, which includes ADR-0034 undo;
   - failed.

2. **`scan.image_assets` gains two nullable columns.**
   - `capture_method` is `camera_shutter`, `camera_auto`, or `file_upload`.
     The client declares it through a new optional `captureMethod` field on
     the upload request. Legacy, multi-view, and older images stay null and
     are reported as "unknown".
   - `perceptual_hash` is a 64-bit difference hash (dHash, 16 hex digits) of
     the normalized analysis image, which is exactly what the model saw. It is
     computed at upload completion. Computation is best-effort: a failure
     leaves it null and never fails the upload.

   The hash correlates outcomes with images without retaining pixels. It
   supports near-duplicate and repeat-capture detection, and linking a scan
   to a copy kept in the private evaluation set. It cannot reconstruct an
   image and is never used to identify an album. Both columns are deleted
   with their scan and account.

3. **Per-user view.** `/account/scan-accuracy` shows the signed-in user's
   label counts, top-1 and top-3 rates, and breakdowns by capture method and
   by model and prompt. It also shows average AI confidence for matched and
   non-matched scans, disposition counts, and their own recent non-matches as
   predicted versus saved.
4. **Operator view.** Users listed in `SCAN_STATS_OPERATOR_USER_IDS` (a
   comma-separated list of user IDs, empty by default) also see the same
   aggregates across all users, plus the number of contributing users. The
   operator view shows counts only: no album titles, hashes, images, or
   per-user rows. Anyone else sees nothing of it.
5. **Privacy.** The privacy notice discloses these signals and the operator
   aggregates.
6. **Deferred.**
   - Image embeddings, deferred to P5.5's measured embeddings decision.
   - Explicit wrong-result reasons on dismissal.
   - A training export that bridges labeled scans into P5.3's private eval
     manifest.

## Consequences

- No backfill is needed for labels. Older images report an unknown capture
  method and have no hash.
- The upload request gains an optional field. As with ADR-0033's crop, an
  old server replica rejects it during a rolling deployment, because request
  schemas are strict. A frozen fixture records the new shape.
- Labels are heuristics. Cosmetic edits normalize away. Substantive title
  differences, such as a cast-recording subtitle, count as `corrected`; the
  per-user page lists those so they can be inspected.
- The scan role's RLS policy already permits whole-table reads, so the
  operator query filters by nothing. Application code is the only gate, and
  it renders the operator section only for allowlisted IDs.
- The account export now declares each image's crop provenance, capture
  method, and perceptual hash as optional fields. ADR-0033 had emitted crop
  provenance without declaring it, so the strict server-side parse rejected
  every export containing an image. Frozen fixtures record the old and new
  image shapes.
- With very few users, the operator counts are not anonymous. The section
  states the number of contributing users so the reader can judge.

## 2026-12-13: Amendment — explicit wrong-album mark

Deriving labels only from confirmations missed suggestions the user rejected
without entering the right album, and ones saved by mistake. This amends
decision 1's "no explicit verdict control".

- `scan.scans.marked_wrong_at` (migration 026) is set and cleared by
  `PUT /scans/{scanId}/feedback` with `{ "suggestionWrong": boolean }`, for a
  scan that reached a result, before or after confirmation.
- A new label, `marked_wrong`, applies to a marked scan with nothing saved,
  and overrides `matched`, `near_miss`, and `no_candidates`. A saved
  `corrected` or `missed` is kept, since it already records the right answer.
- Marking does not remove a saved library item.
- "identified" reads as "Suggested" until confirmed.
