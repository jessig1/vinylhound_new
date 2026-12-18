# Scan/core database rollback

**Type: recovery runbook.** Migrations 021/022 have exceptional tested down
paths. Normal application rollback redeploys known-good images without reversing
migrations. Read [deployment ownership](deployment.md) first.

## Prerequisites

- Operator access to the intended database and the current platform checkout.
- An isolated restored copy for rehearsal, a verified backup, and a recovery plan
  for all migrations applied after 022. Do not run `rollback 1` against a current
  database and assume it reverses 022: it reverses the latest migration.
- Known-good pre-cutover application images and current images for recovery.
  Confirm architecture/digest availability before taking the application offline.
- Stopped application writers/consumers, plus a record of pending confirmations,
  outbox messages, receipts, deletion tombstones, and expected row counts.

## Scan/core schema and role rollback (P4.2 Task 7, ADR-0030)

1. Rehearse against the isolated restore. Resolve later migrations under their
   own recovery plans first. The steps below apply only with 022 at the head.
   Coordinate application shutdown and the compatible pre-cutover image; do not
   let two-connection code run while the restored cross-schema FKs are active.
2. Use the platform's worker command runner and the application's
   `apps/worker/dist/rollback.js` tooling to reverse **one** migration (022).
   The runner form at cutover was
   `bash scripts/aws/run-worker-command.sh rollback 1`; verify the current
   platform runner/context and flags before executing it. This uses the app's
   SSL-aware migration connection. Runtime images do not include `npx`.
3. Inspect the restored `NOT VALID` foreign keys and orphan handling. Reconcile
   or clear stale references using the accepted FK policy before validating
   constraints. Confirm that no in-flight confirmation was lost. See
   [ADR-0030](../decisions/0030-scan-core-physical-split.md) for exact policy.
4. Only after that inspection, reverse 021 in a separate one-migration call.
   Tables return to `public`; role search paths reset. **Preserve deletion
   tombstones before this step:** the down migration drops
   `scan.account_deletions`. Completed-deletion tombstones cannot be rebuilt
   from users that no longer exist. This is a known audit-loss limitation,
   not a loss-free rollback.
5. With compatible pre-cutover code, reconcile a pending confirmation through
   completion and verify its library/copy result. Compare all captured row counts
   and audit state. Do not substitute liveness checks for this evidence.
6. If rolling forward again, apply the appropriate migrations, verify the
   reviewed-release backfill and separate-role access, restore any preserved
   audit state under the recovery plan, and verify confirmation/deletion flows
   before restoring traffic.

## Evidence and limits

Record target database, exact application/image revisions, migration head before
and after, timestamps, pending-work checks, backup reference, audit-loss handling,
and final workflow/user-flow results without credentials or user content.

The [September drill record](../history/platform-transfer-2026-09.md#scancore-schema-and-role-rollback-p42-task-7-adr-0030)
preserves original commands, observed row counts, and the discovered tombstone
loss. It proves that specific drill, not compatibility with later migrations.
Live acceptance remains tied to the relevant task issue and current environment.
