# Session handoff

Updated 2026-12-17. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).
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

- `p-0.0.57`: documentation cleanup on `docs/documentation-guide`.
  [Issue #57](https://github.com/jessig1/vinylhound_new/issues/57) records validation,
  PR, pushed SHA, and final workflow evidence. This task is stacked on unmerged
  [PR #55](https://github.com/jessig1/vinylhound_new/pull/55) (`p-0.0.54`).
- Documentation now has a [task index](README.md), local guides, current
  architecture views, shorter operations runbooks, and dated evidence under
  `docs/history/`. `npm run check:docs` validates local links/anchors and snapshot
  limits; see [scope](../scripts/docs/README.md). No product/architecture decision changed.
- Finish this task's exact-SHA PR workflow monitoring; post-push
  results belong in issue #57. Do not merge either PR.
- Prior delivery: PR #55's CI/Security passed; discovery/worker container scans
  failed, tracked in [#56](https://github.com/jessig1/vinylhound_new/issues/56).
  Recheck those scans for this task; do not claim a healthy pipeline.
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

- Isolated `npm run check` and `npm run build` passed: 57 application test files /
  561 tests, 3 documentation checker tests, and local links/anchors across 119
  Markdown files. See issue #57 for final exact-SHA workflow evidence.
- Shared-checkout validation encountered unrelated frontend formatting changes;
  task checks used a separate checkout with committed dependencies and no secrets.
- Concurrent `apps/web` edits and `package-lock.json` belong to other work; use
  `git status` and preserve them. Existing incident notes remain archived intact.
- Use an isolated database for integration: a development worker can claim test
  outbox rows. Keep OpenAI credentials empty in tests.
- Setup: [local development](guides/local-development.md); conditional machine notes:
  [troubleshooting](guides/troubleshooting.md). Inspect the current shell first.
- [Archive index](handoff/archive/README.md),
  [complete original](handoff/archive/2026-12-17-legacy.md), and
  [current monthly log](handoff/archive/2026-12.md).
  Roadmaps, ADRs, and linked issues hold detailed authoritative records.
