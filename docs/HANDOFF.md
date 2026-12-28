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

## Committed and uncommitted work in the shared checkout

- Committed in `12311a6` (fix scan workflow): camera-only `/scan` with inline
  Approve/Reject, scan rows opening `/scans/<id>`, the stale-scan reaper, the
  library discovery panel, and per-record official artwork
  ([ADR-0036](decisions/0036-official-album-artwork.md), migration 027).
  Earlier notes that called these uncommitted were stale. Open: a saved scan can
  be marked wrong only before leaving its success card or from the batch review,
  so the mark cannot be undone from `/scans/<id>` any more.
- **Uncommitted (Claude, 2026-12-18): shared official albums**
  ([ADR-0037](decisions/0037-shared-official-albums.md), migration 028). A
  record's Spotify link now lives on the shared `albums` row
  (`spotify_album_id`, `official_checked_at`; ID only), so a second user
  saving a known album makes no provider call. `library_items.official_unlinked_at`
  is the per-user hide. Cover, tracklist and label are never stored: the
  discovery layer's shared cache (6 h, 2000 entries, single-flight) serves them
  by ID, with a new internal `GET /internal/v1/discovery/albums?ids=` batch
  route. Pages hydrate `officialMatch` at read time (cache-only), the client
  resolver fills cold entries. New `/albums/{albumId}` page: official album or
  "Custom entry", recorded pressings, and a viewer-only "Your copy" panel;
  name variants of one Spotify album redirect to the oldest row;
  `/library/{id}` links to it. Contract fields `albumId`/`officialAlbumId`
  are additive (new fixture). The old `official_match*` columns are unused.
- **Apply migration 028 to the dev database** (`npm run db:migrate`) before
  running the dev server; it was applied only to throwaway and e2e databases.
  Its backfill nulls `official_match`, which the down migration cannot restore.
- Verified 2026-12-18 (Claude): root typecheck, Prettier and ESLint on every
  touched file, `check:docs`, `check:contracts`, 644 unit tests, all 101
  database integration tests on a throwaway database (twice; dropped), a manual
  run of migration 028 up/down/up against seeded legacy data (agreeing users
  link, conflicts and malformed IDs do not, a cleared match becomes unlinked), and
  desktop-chromium e2e for `album-page`, `official-art`, `library-copies`,
  `library-pagination`, `discover`, `scan-flow`, `live-camera`. The cover tests
  read real Spotify and skip without credentials. Failing before this work and not
  touched by it: the `accessibility` dashboard test and both `saved-music` tests.
  Not run: worker integration, other browser profiles, device checks, a
  second-user e2e (covered by integration and unit tests).
- Next: maintainer review and commit. Migration 029 drops `official_match*`
  once no running version reads them. Open risks: whether a cache shared
  between end users fits Spotify's "temporary caching" terms and its non-commercial
  rule (Developer Policy effective 2027-01-07); shared custom-entry text has no
  moderation path; a wrong shared link has only the per-user unlink as a fix.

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
