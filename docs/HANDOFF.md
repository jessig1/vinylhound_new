# Session handoff

Updated 2026-12-28. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).

## Active task

- [#67](https://github.com/jessig1/vinylhound_new/issues/67) (`p-0.0.67`),
  branch `fix/dashboard-confirmed-scan-link`. Dashboard Latest scans links
  open the saved library record directly when it exists. The scan row and
  View details use the same destination. Unconfirmed scans still open review.
- Scan summaries resolve the saved record ID in the existing core query.
  The scans and batches HTTP responses keep their current shapes. The browser
  regression checks the rendered links and navigation with a confirmed scan.
- Use [#67](https://github.com/jessig1/vinylhound_new/issues/67) and its linked
  pull request for exact commit and workflow results. The task branch was
  prepared in the isolated `vinylhound-dashboard-redirect` worktree because
  the shared checkout already contained local edits.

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
