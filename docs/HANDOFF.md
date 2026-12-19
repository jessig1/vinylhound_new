# Session handoff

Updated 2026-12-18. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).
Read linked history only when relevant.

## Current state and next steps

- Phase 4 is complete; Phase 5 follows [the roadmap](roadmap/phase-5-capture-ai-discovery.md)
  and [detection iterations](roadmap/p5.1-album-detection-iterations.md).
  Public automatic capture remains default-off pending physical-device evidence
  and a private labeled baseline. See ADR-0034/0035.
- PRs [#55](https://github.com/jessig1/vinylhound_new/pull/55),
  [#58](https://github.com/jessig1/vinylhound_new/pull/58),
  [#62](https://github.com/jessig1/vinylhound_new/pull/62), and
  [#63](https://github.com/jessig1/vinylhound_new/pull/63) merged to main.
  They include the documentation and AI workflow templates, dashboard rework,
  and runtime image security updates. PR #60 was superseded by #58.
- Verify the final dashboard design against
  [#59](https://github.com/jessig1/vinylhound_new/issues/59); the user's later
  design direction superseded the earlier PR. The
  [workflow guide](AGENT_WORKFLOW.md) and [prompts](prompts/README.md) are
  available on demand.
- Continue the physical webcam/device trial using [the gate evaluation](CAPTURE_GATE_EVALUATION.md),
  tracked in [#51](https://github.com/jessig1/vinylhound_new/issues/51), then
  D02's consented corpus and labels via [the baseline guide](CAPTURE_BASELINE_D02.md).

## Uncommitted work in the shared checkout (not on a branch or PR)

- `/scan` is camera-only (auto-starting; file upload shown only when the camera
  is unavailable) with inline Approve/Reject results polled from the batch
  endpoint; stale restored sessions resume per record. Scan rows now open
  `/scans/<id>`, and a saved scan opens its library album. Also uncommitted: a
  worker sweep that fails scans stuck queued/processing (`STALE_SCAN_REAP_*`
  settings) plus repository support, and a library discovery panel.
- Official artwork ([ADR-0036](decisions/0036-official-album-artwork.md)):
  saved records get a Spotify album match (cover, source, time) in
  `library_items.official_match` (migration 027, applied to the dev database).
  Grids, the dashboard and the profile show the official cover and fall back to
  the user's photo; the profile lists every photo under "Your photos" and can
  clear a match or look again. Matching is lazy (`POST /library/official-matches`,
  a few records per page view), exact-by-ID for Spotify saves and artist+title
  agreement otherwise, so a garbled scan title keeps the photo. Dry run on the
  five scanned albums matched four. Not built: choosing a specific album by hand.
- Verified 2026-12-18 (Claude): root typecheck, Prettier and ESLint on touched
  files, 593 unit tests, `check:contracts`, all 91 database integration tests
  (isolated database), and desktop-chromium e2e for `scan-flow`, `live-camera`,
  `library-copies`, `library-pagination`, `discover` and the new `official-art`.
  Failing before this work and not touched by it: the `accessibility` dashboard
  test (`aria-expanded` on the dashboard search input) and both `saved-music`
  tests (favorite and playlist controls were hidden from the record page). Not
  run: worker integration, other browser profiles, responsive/device checks, a
  review of the worker/library-discovery changes.
- Next: review and commit this set (the maintainer owns commits). Open question:
  a saved scan can be marked wrong only before leaving its success card or from
  the batch review, so the mark cannot be undone from `/scans/<id>` any more.

## Open gates

- [#52](https://github.com/jessig1/vinylhound_new/issues/52): deployed database
  `crop_provenance` preflight and environment checks.
- [#53](https://github.com/jessig1/vinylhound_new/issues/53): development
  dispatch token configuration and deployment verification.
- Manual gates remain in [#12](https://github.com/jessig1/vinylhound_new/issues/12),
  [#13](https://github.com/jessig1/vinylhound_new/issues/13),
  [#14](https://github.com/jessig1/vinylhound_new/issues/14),
  [#15](https://github.com/jessig1/vinylhound_new/issues/15), and
  [#20](https://github.com/jessig1/vinylhound_new/issues/20).
  AWS tagging remains in [#11](https://github.com/jessig1/vinylhound_new/issues/11).
- Issues #29, #54, #56, #57, #61, and #64 were closed with evidence in their
  issue or linked PR. Check current GitHub status before acting on older records.

## Verification and workspace

- The merged PRs passed their CI, Security, and Platform checks. The runtime
  security fix also passed local `npm run check` and local image builds; details
  and the earlier failed scans are recorded in #56 and #64. Check the latest
  main Actions and development dispatch before assuming deployment succeeded.
- Claude previously reported desktop dashboard and accessibility checks after
  the rework; responsive/device verification remains open in #59 and #20.
- Use an isolated database for integration: a development worker can claim test
  outbox rows. Keep OpenAI credentials empty in tests.
- Setup: [local development](guides/local-development.md); conditional machine
  notes: [troubleshooting](guides/troubleshooting.md).
- [Archive index](handoff/archive/README.md), [original legacy log](handoff/archive/2026-12-17-legacy.md),
  and [current monthly log](handoff/archive/2026-12.md). Roadmaps, ADRs, and
  linked issues hold detailed authoritative records.
