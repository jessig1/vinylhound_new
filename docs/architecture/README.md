# VinylHound architecture package

**Type: reference and diagram index.** These views describe the implemented
system; future options are explicitly labeled. The concise authoritative
application summary is [ARCHITECTURE.md](../ARCHITECTURE.md).

## Reading path

1. [Current system](01-current-system.md): context, runtime boundaries, local topology.
2. [Scan lifecycle](02-scan-lifecycle.md): upload, analysis, retries, review, asynchronous confirmation.
3. [Data architecture](03-data-architecture.md): schema ownership, soft references, audit and storage.
4. [Cloud deployment](04-target-production.md): implemented AWS tiers and platform ownership.
5. [Evolution plan](05-evolution-plan.md): proposed follow-ups and their evidence gates.

## Status legend

| Label      | Meaning                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- |
| Current    | Implemented in source/accepted decisions; does not claim an environment is active or healthy |
| Proposed   | Unimplemented option requiring its stated evidence and decision                              |
| Historical | Dated evidence; consult the current summary before acting                                    |

## Architecture at a glance

| Concern        | Current implementation                                          | Detailed reference                                                              |
| -------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Runtime        | Web/worker; standalone discovery in staging/production          | [Summary](../ARCHITECTURE.md#decision-summary)                                  |
| Persistence    | One PostgreSQL deployment, separate scan/core schemas and roles | [Data](03-data-architecture.md)                                                 |
| Delivery       | Local BullMQ/Redis; cloud SQS; durable outboxes and receipts    | [Lifecycle](02-scan-lifecycle.md)                                               |
| Confirmation   | Three-hop scan to core to scan event pipeline                   | [ADR-0028](../decisions/0028-async-scan-confirmation.md)                        |
| Identity       | Fixed local user or Clerk mapped to an internal user            | [Authentication](../ARCHITECTURE.md#authentication)                             |
| Infrastructure | Platform repository owns deployments and state                  | [Cloud](04-target-production.md)                                                |
| Capture        | Manual-first, experimental auto capture default-off             | [ADR-0034](../decisions/0034-manual-first-capture-and-detector-resequencing.md) |

## Scope boundaries

AI and catalog results remain candidates. User confirmation does not prove an
edition without supporting evidence. Discovery owns no canonical rows; its
single-replica coordination limit remains intentional. Recognition reuse,
non-album rejection, and embeddings are proposals, not active analysis gates.
Use [ADRs](../decisions/README.md) for decisions and [the roadmap](../ROADMAP.md)
for completion and manual acceptance gates.
