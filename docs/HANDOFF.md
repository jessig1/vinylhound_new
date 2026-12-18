# Session handoff

Updated 2026-12-17. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).
Read linked history only when relevant.

## Current state

- Phase 4 is complete. Phase 5 follows [the roadmap](roadmap/phase-5-capture-ai-discovery.md)
  and [detection iterations](roadmap/p5.1-album-detection-iterations.md).
- PR [#50](https://github.com/jessig1/vinylhound_new/pull/50) is merged at
  `cb738d789a31615d50745314829e118f0e67d3e2` (verified via GitHub this session).
  Manual-first capture, scan accuracy, wrong-album feedback, and stale-batch
  recovery are implemented. Checkout started on `main` at `32f8a86`.
- Public automatic capture remains default-off. Physical-device evidence and
  private labeled baseline work remain open. Synthetic tests do not prove
  detector recall or AI accuracy. See ADR-0034/0035 and the roadmap.
- Claude reported on 2026-12-17 that the expired development OpenAI key was
  rotated and re-injected by a platform redeploy; the maintainer confirmed a
  successful scan. This session did not retest deployment. See the
  [legacy session log](handoff/archive/2026-12-17-legacy.md#session-log).

## Active task and resume point

- Security task `p-0.0.56` merged in PR #63. See [issue #56](https://github.com/jessig1/vinylhound_new/issues/56) and [issue #64](https://github.com/jessig1/vinylhound_new/issues/64) for scan evidence and main-branch results. Issue #29 closed after staging rehearsal and authenticated smoke evidence.

- `p-0.0.54`: compact shared handoff and archived history.
  [Issue #54](https://github.com/jessig1/vinylhound_new/issues/54) holds delivery
  evidence and the PR link. Branch: `docs/compact-agent-handoff`. Local checks passed; PR delivery and
  exact-SHA workflow monitoring remain pending (see issue #54 for results).
- Finish documentation task delivery: checks, focused commit/PR, and exact-SHA
  workflow monitoring. Do not merge the PR.
- For feature continuation: run the manual-first physical webcam/device trial
  using [the gate evaluation](CAPTURE_GATE_EVALUATION.md), tracked in #51.
- Continue D02's consented raw corpus and verified labels using
  [the baseline guide](CAPTURE_BASELINE_D02.md). Follow ADR-0034's paired
  D07/D08a comparison; D04 is dropped. Measure model license, size, and device
  latency before integration. Public automatic capture remains gated.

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

- `npm run check` passed: formatting, lint, type checks, 57 test files / 561 tests.
  Documentation-only task; no application build needed. Historical green runs
  are not current checks.
- Pre-existing edits in `apps/web/src/app/globals.css`,
  `apps/web/src/app/scans/[scanId]/page.tsx`, and `package-lock.json` belong to
  other work. Preserve them. Existing handoff incident notes are archived intact.
- Use an isolated database for integration: a development worker can claim test
  outbox rows. Keep OpenAI credentials empty in tests.
- Machine guidance: [CLAUDE.md](../CLAUDE.md) and [README.md](../README.md).
  Inspect the current shell before applying WSL notes.
- [Archive index](handoff/archive/README.md),
  [complete original](handoff/archive/2026-12-17-legacy.md), and
  [current monthly log](handoff/archive/2026-12.md).
  Roadmaps, ADRs, and linked issues hold detailed authoritative records.
