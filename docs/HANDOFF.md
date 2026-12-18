# Session handoff

Updated 2026-12-18. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).
Read linked history only when relevant.

## Current state

- Phase 4 is complete. Phase 5 follows [the roadmap](roadmap/phase-5-capture-ai-discovery.md)
  and [detection iterations](roadmap/p5.1-album-detection-iterations.md).
- PR [#50](https://github.com/jessig1/vinylhound_new/pull/50) is merged at
  `cb738d789a31615d50745314829e118f0e67d3e2` (verified during the prior handoff task).
  Manual-first capture, scan accuracy, wrong-album feedback, and stale-batch
  recovery are implemented. Base application revision is `32f8a86`.
- Public automatic capture remains default-off. Physical-device evidence and
  private labeled baseline work remain open. Synthetic tests do not prove
  detector recall or AI accuracy. See ADR-0034/0035 and the roadmap.
- Claude reported on 2026-12-17 that the expired development OpenAI key was
  rotated and re-injected by a platform redeploy; the maintainer confirmed a
  successful scan. This session did not retest deployment. See the
  [legacy session log](handoff/archive/2026-12-17-legacy.md#session-log).

## Active task and resume point

- Workflow task `p-0.0.61` is in PR #62, with templates and the guide merged in PR #58. See [issue #61](https://github.com/jessig1/vinylhound_new/issues/61) for verification and delivery.

- Security task `p-0.0.56` merged in PR #63. See [issue #56](https://github.com/jessig1/vinylhound_new/issues/56) and [issue #64](https://github.com/jessig1/vinylhound_new/issues/64) for scan evidence and main-branch results. Issue #29 was closed after its staging rehearsal and authenticated smoke evidence.

- `p-0.0.61` adds a [workflow guide](AGENT_WORKFLOW.md) and nine
  [reusable prompts](prompts/README.md). [Issue #61](https://github.com/jessig1/vinylhound_new/issues/61)
  holds verification and delivery evidence. The templates are in `667a001` on
  documentation PR [#58](https://github.com/jessig1/vinylhound_new/pull/58).
  The follow-up branch `docs/ai-workflow-finish` links the templates from the
  project README and aligns contributor checks with AGENTS.md.
- Complete or verify the workflow task's PR checks through issue #61. Agent
  workflow advice and prompt templates are loaded on demand.
- `p-3.4.5` (Codex) added the dashboard intake panel. Claude then reworked it
  on the maintainer's direction on 2026-12-17. The rework is in `667a001` on #58:
  an "Add an album" block centred in the upper third with a live Spotify
  suggestion search (artists open their discography; albums save to collection
  or wishlist inline or open for detail) beside the "Scan an album" button;
  slate-blue/sage/light-gray tokens app-wide; Favorites and Playlists hidden
  from navigation and record pages; the Collection/Wishlist toggle strip
  removed; a Spotify type-ahead in manual scan review. Discover stays in both
  navigation layouts. [Issue #59](https://github.com/jessig1/vinylhound_new/issues/59)
  records the published commit in [PR #60](https://github.com/jessig1/vinylhound_new/pull/60).
  PRs #55, #58, and #60 are open. Earlier CI and Security runs passed. Check the
  PRs for current outcomes. Recurring Platform findings are tracked in
  [issue #56](https://github.com/jessig1/vinylhound_new/issues/56).
- Feature continuation: run the manual-first physical webcam/device trial using
  [the gate evaluation](CAPTURE_GATE_EVALUATION.md), tracked in #51, then continue
  D02's consented raw corpus/labels via [the baseline guide](CAPTURE_BASELINE_D02.md).
  ADR-0034 pairs D07/D08a; D04 is dropped. Public automatic capture stays gated.

## Open gates and tracked work

- [#51](https://github.com/jessig1/vinylhound_new/issues/51): physical-device trial.
- [#52](https://github.com/jessig1/vinylhound_new/issues/52): deployed database
  `crop_provenance` preflight. PR #50 is merged; do not assume this gate passed.
  Migrations through 026 and operator allowlist setup need environment checks.
- [#53](https://github.com/jessig1/vinylhound_new/issues/53): development dispatch
  token configuration; verify before relying on automatic deploys.
- Earlier manual gates remain open in
  [#12](https://github.com/jessig1/vinylhound_new/issues/12),
  [#13](https://github.com/jessig1/vinylhound_new/issues/13),
  [#14](https://github.com/jessig1/vinylhound_new/issues/14),
  [#15](https://github.com/jessig1/vinylhound_new/issues/15),
  [#20](https://github.com/jessig1/vinylhound_new/issues/20), and
  [#29](https://github.com/jessig1/vinylhound_new/issues/29).
  AWS tagging: [#11](https://github.com/jessig1/vinylhound_new/issues/11).
- Optional follow-ups from prior sessions: safe provider error diagnostics,
  cleanup of never-submitted undone capture objects, and a versioned
  "no album visible" outcome. Consult ADR-0034 and history when scoped.

## Verification and workspace

- After the Claude rework: typecheck, Prettier, touched-file ESLint, `vitest`
  (561 tests), and all workspace builds passed; dashboard, suggestion panel
  (real Spotify data), collection, wishlist, scan, and manual review pages were
  screenshot-checked in headless Chromium at 1280 px. The `discover.e2e.ts`
  dashboard test was rewritten for the suggestion panel and passed on desktop
  Chromium with its axe check. Claude reported a root ESLint blocker due to an
  old validation checkout inside `tmp/`. That path was absent on 2026-12-18.
- This session's isolated `npm run check` and workspace build passed. The
  documentation checker examined 130 Markdown files. See #61 for delivery.
- The app and lockfile edits in `667a001` belong to the dashboard work. The
  workflow follow-up covers documentation. See the monthly log for context.
- Use an isolated database for integration: a development worker can claim test
  outbox rows. Keep OpenAI credentials empty in tests.
- Setup: [local development](guides/local-development.md); conditional machine notes:
  [troubleshooting](guides/troubleshooting.md). Inspect the current shell first.
- [Archive index](handoff/archive/README.md),
  [complete original](handoff/archive/2026-12-17-legacy.md), and
  [current monthly log](handoff/archive/2026-12.md).
  Roadmaps, ADRs, and linked issues hold detailed authoritative records.
