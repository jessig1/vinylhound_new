# Monitoring, recovery, and cleanup

**Type: runbook/reference.** Application signals and recovery procedures.
Cloud resources are operated from the platform repository; verify actual
configuration before relying on retention periods or alarms. Historical numeric
measurements live in [the evidence archive](../history/performance-cost-2026-09.md).

## Resource tagging

Use the current platform roots' provider default tags for supported resources.
Verify `Application`, `Environment`, owner, managed-by, and expiry conventions
against the owning root before changing them. Activate cost-allocation tags in
AWS Billing before relying on tag-based spend reports; tag activation is separate
from Terraform applying tags. Use resource-tag searches to check partial deploys.
[Issue #11](https://github.com/jessig1/vinylhound_new/issues/11) tracks the
cross-root audit and bootstrap tagging gaps. Historical tagging detail is in
[the September cost inventory](../history/performance-cost-2026-09.md).

## Backup and restoration

Managed PostgreSQL must retain daily backups and point-in-time recovery for at
least 30 days. Object storage versioning protects against accidental object
deletion; its retention must be at least the database recovery period. Test a
restore monthly and after a database-provider change:

1. Restore a production backup to an isolated database and use separate,
   non-production storage credentials.
2. Apply `npm run db:migrate` (needs `DATABASE_URL` plus `SCAN_DATABASE_URL`/
   `CORE_DATABASE_URL` pointed at the restored database's own scan/core
   roles, P4.2 Task 7), start one web instance and one worker against the
   restored database, and verify an account export and a representative
   scan audit trail (without sending a provider request).
3. Record the backup timestamp, restore duration, result, and operator in the
   incident log; investigate any mismatch before relying on the backup.

For local and CI smoke verification, `npm run ops:restore-test` makes a logical
dump of the Compose PostgreSQL database, restores it to the isolated
`vinylhound_restore_verification` database, checks the migration table, then
removes that temporary database and dump. It never targets the application
database for deletion.

## Monitoring and alerts

Load balancers should probe `GET /api/healthz`; orchestration readiness checks
should probe `GET /api/readyz`, which verifies PostgreSQL without exposing
connection details. Both return `Cache-Control: no-store` and are public so an
external monitor can reach them in production auth mode.

Collect JSON-capable application logs from web and worker processes. Retain the
stable request, scan, outbox message, job, and attempt IDs already emitted by
the application, but never signed URLs, credentials, or image bytes. Every
`apps/web` API route logs one `{"event":"http_request",...}` line (`route`,
`method`, `status`, `durationMs`, `requestId`, and `correlationId` if the
caller sent one) via a shared `withRoute` wrapper
(`apps/web/src/server/http.ts`), so this is no longer only true of the durable
IDs — an inbound `x-request-id` header is validated (bounded length/charset,
dropped rather than rejected if malformed) and forwarded as `correlationId`
onto the outbox row, the job payload, and the `scan_attempts` row the worker
writes, so one caller-supplied trace value can be grepped across the HTTP
request, the queued job, and the analysis attempt. It is untrusted metadata
only: never used for lookups, joins, or authorization. The upload-complete
route additionally logs `{"event":"upload_complete_timing",...}` with
`uploadPhaseDurationMs` (readback plus validation) and
`normalizationPhaseDurationMs` (deriving and storing the analysis/thumbnail
variants) separated; the worker logs `{"event":"scan_analysis_timing",...}`
with `storageFetchDurationMs` and `providerCallDurationMs` split out from the
existing bundled `scan_attempts.duration_ms`.

Write queryable log events as one `console.info(JSON.stringify(...))` call;
Node object inspection can wrap a record across multiple Lambda log events.
The [historical performance report](../history/performance-cost-2026-09.md#reconciled-performance-and-cost-signals-p35-task-3-2026-09-18)
contains the original diagnosis and Logs Insights queries. Alert on:

- readiness failures or sustained 5xx responses;
- queue age above five minutes, outbox publish failures, and worker restarts;
- analysis failure/rate-limit spikes and p95 attempt duration regressions;
- daily provider spend reaching 70%, 90%, and 100% of the OpenAI project cap;
- unexpected 429 `quota_exceeded` volume (a possible abuse signal).

## Abuse and spend controls

The web process enforces these limits transactionally before each initial
submission or retry is written to the outbox: `USER_DAILY_ANALYSIS_LIMIT`,
`USER_ACTIVE_SCAN_LIMIT`, and `USER_MONTHLY_SPEND_LIMIT_USD`. Pending scans
reserve `SCAN_COST_RESERVATION_USD` each, so a burst cannot spend past the
monthly limit while token usage is still unknown. This check is the single
authoritative gate: it takes a per-user `pg_advisory_xact_lock` first, so
concurrent tabs or batch submissions see a consistent reservation balance
before either can enqueue. The defaults are for local development; production
must deliberately set values aligned with the OpenAI project's hard monthly
limit. The OpenAI project must additionally have its own spend cap and rate
limits, because application controls are defense in depth.

`GET /quota` (P3.1) reports the same three signals as an advisory, unlocked
read — `{ used, limit, remaining }` per dimension plus `admissible` — so the
`/scan` capture session can decide whether to start expensive upload/
normalization work before spending it, without paying the lock's
serialization cost on every page load. `POST /scans` runs the same unlocked
check before creating a genuinely new scan, rejecting early when it is
already clearly inadmissible. Both are best-effort: they can be stale under
concurrency in either direction, and the transactional check above remains
the only thing that can actually block a submission.

**Reconciling the defaults.** `USER_ACTIVE_SCAN_LIMIT` (20) intentionally
equals `MAX_SCANS_PER_BATCH` (20): a full capture session should be able to
have every one of its records in flight at once without a second,
independent ceiling cutting it off first. `USER_DAILY_ANALYSIS_LIMIT` (100)
is set well above the active-scan limit so a day of normal retries and
several sessions do not routinely collide with it; `ANALYSIS_CONCURRENCY`
(1) governs how many analysis jobs one worker process runs at a time, not
how many a user may have queued, so it is independent of the per-user limits
by design and is scaled by adding worker capacity, not by relaxing quota.

**Queue-pressure pause/resume.** When the active-scan or daily/spend limit is
already exhausted, `/scan` shows why (via `GET /quota`'s `blockedBy`) and
disables starting or resuming a session rather than letting requests fail
into an opaque error. If a record's submit is rejected mid-session anyway
(the advisory check raced a concurrent submission), the session does not
retry it automatically — it surfaces the failure, refreshes the quota
banner, and waits for the user to retry once headroom returns, polled every
20 seconds while blocked. This applies uniformly to all three quota
dimensions; there is no separate faster path for an active-scan limit that
is expected to clear soon versus a daily/spend limit that will not clear
until its window resets; the difference shows up only in the banner's
message, not in retry behavior.

**Batch rollover.** A single batch's `MAX_SCANS_PER_BATCH` (20) ceiling does
not change and is not a per-session limit: a continuous capture session may
span more than one batch so a user is never hard-stopped at 20 records.
Implemented by P3.2's continuous-capture state machine. The original
one-shot picker limit was removed so this path is reachable:

- The session, not the batch, is the client-side unit of continuity. The
  client tracks an ordered list of batch IDs for one session instead of a
  single `batchId`; `createOrGetScan` already rejects a new scan against a
  full batch with a distinct `batch_scan_limit` error
  (`packages/database/src/scan-repository.ts:154-158`), which is the signal
  a rolled-over client reacts to (proactively tracking its own per-batch
  count to roll over before hitting the limit is also valid — either way,
  the server's rejection is authoritative and must never be silently
  retried against the same batch).
- On rollover, the client calls `POST /batches` for a new batch and directs
  every subsequent record's `POST /scans` at the new batch ID. No schema,
  contract, or server change is required: this composes the existing
  `POST /batches` + `POST /scans` primitives, which already treat a batch as
  an unordered collection of independently tracked scans (ADR-0006). No
  batch-of-batches or session-level persisted entity is introduced.
- Review-later navigation and the persisted `localStorage` queue key on the
  session's batch list, not one ID: the "review them now" link points at the
  most recent still-open batch, with earlier rolled-over batches from the
  same session listed alongside it rather than replaced.
- Quota headroom is unaffected by rollover: `USER_ACTIVE_SCAN_LIMIT` and
  `USER_DAILY_ANALYSIS_LIMIT` count a user's scans regardless of which batch
  they belong to, so a session that rolls over into a second, third, or later
  batch is still governed by the same active-scan/daily/spend ceilings
  described above. If headroom is exhausted exactly at a rollover boundary,
  the existing queue-pressure pause/resume behavior applies unchanged — the
  session pauses and waits for headroom, then creates the new batch once
  resumed rather than treating rollover as a separate failure mode.

## Abandoned uploads

A scan left `awaiting_upload` — created, possibly with images attached, but
never submitted — does not count against any of the quota dimensions above,
but it does hold one of a batch's 20 scan slots and can leave uploaded image
objects in storage indefinitely (a closed tab, a crashed browser, a
recapture that never got its new photo reattached). The worker polls for
these independently of the outbox (`ABANDONED_UPLOAD_CLEANUP_INTERVAL_MS`,
default 30 minutes) and cancels any `awaiting_upload` scan with no activity —
neither the scan nor any of its images was created — within the last
`ABANDONED_UPLOAD_TTL_HOURS` (default 24). A scan a user is still actively
adding photos to is left alone even if it was originally created long
before the TTL, since the check looks at the most recent image, not only the
scan's own creation time. Canceling frees the batch slot the same way an
explicit cancel does; each of the scan's images' `original`/`analysis`/
`thumbnail` and linked crop objects is then deleted from storage best-effort (logged, not
retried, mirroring `DELETE /account`'s cleanup) rather than left orphaned.

## AWS telemetry and budget

SQS supplies queue depth, age, in-flight, and dead-letter metrics without a
custom polling namespace. Staging scales workers from one to five ECS tasks on
visible queue depth and web from one to three on CPU. Production uses
Kubernetes HPAs for web and worker pods and CloudWatch alarms for SQS age/DLQ;
EKS control-plane logs retain API, audit, and authenticator events. Lambda and
staging logs retain seven days; production logs retain thirty days.

Development has a $10 monthly budget notification, staging $20
(`infra/terraform/environment/monitoring.tf:125-128`, previously undocumented
here), and production $25 — all three at 40%, 60%, 80%, and 100% thresholds.
Deployment checks account month-to-date AWS spend and refuses normal
production activation at $20. A production operator can use the explicit
break-glass input only after reviewing active resources and the requested
TTL. Budget data is delayed and is not a hard cap; the hourly TTL teardown
remains the primary cost control.
