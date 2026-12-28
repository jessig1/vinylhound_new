# Session handoff

Updated 2026-12-28. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).

## Dashboard navigation handoff

- Task `p-0.0.67` is implemented on `fix/dashboard-confirmed-scan-link`.
  The PR was open when this handoff was written. Recheck the PR head and its
  three workflows before maintainer review. The fix is ready for review once
  those checks pass. [Issue #67](https://github.com/jessig1/vinylhound_new/issues/67)
  · [PR #68](https://github.com/jessig1/vinylhound_new/pull/68)
- Latest scans opens the saved library record directly from the row and
  **View details**. A scan without a saved record opens its scan result.
  See [product behavior](PRODUCT.md#confirm-and-organize),
  [the dashboard row](../apps/web/src/app/dashboard/scan-activity-row.tsx),
  and [the scan-flow browser regression](../apps/web/e2e/scan-flow.e2e.ts).
- Implementation commit `e70c44a` passed the Chromium scan flow, 644 unit
  tests, 101 database integration tests, and the production build. CI,
  Security, and Platform passed for that commit. See the
  [verification record](https://github.com/jessig1/vinylhound_new/pull/68#issuecomment-8167710385)
  and use the PR's checks for the latest head.
- Continue from this branch. On the original Windows machine, its checkout
  is the sibling `vinylhound-dashboard-redirect` worktree. The main checkout
  contained local edits when this task started.

## Project state and next steps

- Phase 4 is complete. Phase 5 follows the
  [roadmap](roadmap/phase-5-capture-ai-discovery.md) and
  [detection iterations](roadmap/p5.1-album-detection-iterations.md).
  Continue the physical-device trial in
  [#51](https://github.com/jessig1/vinylhound_new/issues/51), then collect
  the consented, labeled corpus via [the baseline guide](CAPTURE_BASELINE_D02.md).
- Shared official albums and migration 028 are committed on main in
  `90f02ef`. See [ADR-0037](decisions/0037-shared-official-albums.md) for
  the design. Follow [local setup](guides/local-development.md) to migrate a
  development database that predates those changes.
- Existing manual gates remain tracked in
  [#12](https://github.com/jessig1/vinylhound_new/issues/12),
  [#13](https://github.com/jessig1/vinylhound_new/issues/13),
  [#14](https://github.com/jessig1/vinylhound_new/issues/14),
  [#15](https://github.com/jessig1/vinylhound_new/issues/15), and
  [#20](https://github.com/jessig1/vinylhound_new/issues/20). AWS tagging is
  tracked in [#11](https://github.com/jessig1/vinylhound_new/issues/11).
- See the [December archive](handoff/archive/2026-12.md) and
  [archive index](handoff/archive/README.md) for previously reported checks.
