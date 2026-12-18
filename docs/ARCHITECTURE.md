# Architecture

**Type: reference. Scope: implemented application and deployment design.**
For diagrams, see the [architecture package](architecture/README.md). Runtime
health and completed manual gates require deployment evidence, not this page.

## Decision summary

VinylHound has web and worker application processes with explicit scan/core
ownership. Local and development environments keep catalog/discovery adapters in
process; staging and production add a standalone discovery service (ADR-0025).
PostgreSQL is authoritative. BullMQ/Redis transports local jobs; AWS uses SQS
(ADR-0016). S3-compatible storage holds private source images and derivatives.

| Environment       | Application runtime                                      | Queue        | Discovery                    |
| ----------------- | -------------------------------------------------------- | ------------ | ---------------------------- |
| Local             | Next.js + Node.js worker                                 | BullMQ/Redis | In-process adapters          |
| Development cloud | API Gateway/Next.js Lambda + event-driven worker Lambdas | SQS          | In-process adapters          |
| Staging           | ALB + ECS Fargate web/worker                             | SQS          | Single ECS service           |
| Production        | CloudFront/WAF + private ALB + EKS workloads             | SQS          | Single Kubernetes deployment |

Staging and production are activated just in time and normally rest inactive.
Scan/core are ownership and transaction boundaries inside web/worker, not two
additional independently deployed application servers. They use separate
PostgreSQL schemas and least-privilege roles in one database deployment.

## Why asynchronous scans

Uploads and provider analysis are slow, retryable, and billable. HTTP submission
commits a scan and an outbox message; queue publication and provider calls run
later. Browser refresh or a queue outage does not lose the accepted request.

## Core flow

1. Web creates an `awaiting_upload` scan and returns short-lived upload instructions.
2. The browser uploads to private object storage. Completion validates MIME,
   decoded type, size, dimensions, checksum, and ownership; it derives bounded
   analysis and thumbnail images. Automatic crops retain source provenance
   under ADR-0033; manual/file/multi-view paths retain their source policy.
3. Submission atomically writes `queued` and `scan.analyze.v1` to the scan outbox.
4. The outbox publisher sends a deterministic job, then marks it published.
   The analysis consumer records delivery audit data, reads validated images,
   and calls OpenAI with request-scoped image data and structured output.
5. Domain policy determines `identified`, `needs_review`, or `unresolved`.
   The UI calls high-confidence results "Suggested"; user review is still required.
6. Confirmation stores the reviewed choice and `scan.confirmed.v1` in a scan
   transaction. A core consumer resolves catalog/library rows and writes a
   dedupe receipt plus `confirmation.completed.v1` in a core transaction.
   Scan consumes completion into its projection. The browser polls while the
   confirmation is pending (ADR-0028).

Each owned confirmation creates a physical copy under a reused or new collection
item; wishlist confirmation creates no copy. Candidate metadata remains
reviewable. Idempotency and inbox receipts prevent duplicate effects on replay.
See the [lifecycle diagram](architecture/02-scan-lifecycle.md) and [API](API.md).

## Boundaries

| Boundary          | Responsibility                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------- |
| Browser           | Capture, preview, bounded local queue, direct upload, review, polling                    |
| Web/API           | Identity, authorization, signed operations, commands/queries, idempotency                |
| Worker            | Publication, analysis, confirmation consumption/projection, cleanup                      |
| Scan schema       | Scans, batches, images, attempts, candidates, confirmations, outbox, deletion tombstones |
| Core schema       | Users, catalog, library/copies, favorites/playlists, confirmation receipts               |
| Domain            | Review policy, state transitions, identity and library rules                             |
| Provider packages | OpenAI, MusicBrainz/Spotify, queue, and storage adapters behind ports                    |

Repository functions use typed `ScanDatabase` or `CoreDatabase` handles.
Cross-schema foreign keys and runtime grants were removed in migrations 021/022;
soft audit references and liveness checks replace cross-boundary joins/cascades.
See [data ownership](architecture/03-data-architecture.md) and ADR-0030.

## Discovery service (P4.1, ADR-0025)

`DISCOVERY_SERVICE_URL` selects remote clients implementing the same provider
ports as local adapters. Internal calls carry short-lived signed tokens binding
caller identity and acting user (`packages/service-auth`). Discovery owns no
canonical rows; reviewed catalog/library writes remain core-owned.

Discovery runs exactly one instance per staging/production environment with a
stop-then-start rollout (ADR-0026). Its cache/rate limiter is in-process;
scaling replicas requires a coordination decision. It is not independently
safe to autoscale like web/worker.

## Scan and core services (P4.2, ADR-0027 through ADR-0030)

The confirmation flow has three durable hops: scan acceptance, core library
application, then scan completion projection. Separate dispatch loops prevent
analysis backlog from blocking confirmation. The default confirmation dispatch
interval is 200ms; the p95 confirmation-to-library target is 2000ms and is logged
as `confirmationToLibraryLatencyMs` (ADR-0028 amendment).

Account deletion drains pending confirmations before final deletion, blocks new
confirmations, and performs ordered scan/core cleanup (ADR-0029/0030). Immediate
and deferred paths both attempt object cleanup. Failures remain operational
concerns; do not describe cleanup as a cross-schema database cascade.

## Platform delivery repository (P4.3 Task 1, ADR-0031)

The transfer is implemented. [vinylhound-platform](https://github.com/jessig1/vinylhound-platform)
sole-owns all four Terraform roots, Kubernetes definitions, and live
deploy/deactivation writes. Application source, Dockerfiles, validation, and
image builds stay here. Application deploy workflow/infra copies are frozen
references, with old writer trust revoked.

Development image publication may dispatch deployment when the token is
configured. Staging verifies immutable image digests; production promotes
verified artifacts. Read [operations](OPERATIONS.md) and the platform repository
before any live action; a push does not prove a deployment succeeded.

## Deployment evolution

Phase 4 measured and retained discovery and scan/core boundaries; see the
[P4.4 results](roadmap/p4.4-verify-benefits.md). Phase 5 now prioritizes reliable
capture and private evaluations. New scaling, recognition reuse, or provider
changes require measurements and the relevant ADR, not the old MVP assumptions.
See [future work](architecture/05-evolution-plan.md).

## Reliability and observability

- Stable request/scan/job/attempt IDs connect HTTP, outbox, provider, and audit data.
- Mutations, publication, and consumers tolerate retries using idempotency keys
  and durable state. Queue delivery is at least once, not exactly once.
- Retry normalized transient timeouts/rate limits/5xx with bounded backoff;
  invalid inputs and schema failures remain terminal and visible.
- Provider output is untrusted; persist model/prompt versions, usage, evidence,
  and reviewed corrections. Do not log image bytes, secrets, or signed URLs.
- Submission/retry quotas are transactional; pending work reserves estimated
  cost. Provider/account budgets remain separate safeguards.
- `GET /api/healthz` checks process liveness; `GET /api/readyz` checks database
  readiness without exposing connection details. See [monitoring](operations/monitoring.md).

## Authentication

`AUTH_MODE=development` uses a fixed internal `DEVELOPMENT_USER_ID`, supporting
local and synthetic tests without provider keys. `AUTH_MODE=production` uses
Clerk via Next.js proxy protection and server-side identity resolution. Clerk
subjects map to internal `users.id`; repository queries still enforce ownership.
See ADR-0013 and [security](SECURITY.md).

## Phase 2 AWS deployment

The accepted runtime tiers remain implemented; see [cloud deployment](architecture/04-target-production.md).
Development uses event-driven Lambdas without a VPC/idle worker; staging uses
private ECS tasks; production uses EKS and a private ALB reached by CloudFront.
Cloud queues use SQS and images use private S3. Active JIT resources and persistent
data have separate lifecycles. The remaining operational rehearsal gates are
tracked independently in the [roadmap](ROADMAP.md).
