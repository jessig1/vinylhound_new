# Current system

**Type: reference. Status: current implementation; environment scope noted below.**
See [the summary](../ARCHITECTURE.md) for boundary details and accepted decisions.

## System context

```mermaid
flowchart LR
  User[Record collector] --> Web[Next.js web/API]
  Web --> Objects[(Private image storage)]
  Web --> Data[(PostgreSQL scan/core)]
  Worker[Worker] --> Data
  Worker --> AI[OpenAI Responses API]
  Web --> Discovery[MusicBrainz/Spotify adapters]
  Discovery --> Providers[External catalog/discovery APIs]
```

The browser captures/uploads, reviews candidates, and manages saved records.
Web handles identity and ownership. Worker handles analysis, event delivery,
confirmation, and cleanup. MusicBrainz supplies reviewable catalog metadata;
Spotify supplies discovery candidates. Provider output is not canonical truth.

## Container view

```mermaid
flowchart TB
  Browser[Browser] --> Web[Web: UX and HTTP]
  Browser -->|signed upload| Objects[(Private objects)]
  Web -->|scan commands| Scan[(scan schema)]
  Web -->|library queries/commands| Core[(core schema)]
  Web -->|validate/normalize| Objects
  Publisher[Worker publishers] --> Scan
  Publisher --> Core
  Publisher --> Queue[(Local BullMQ / cloud SQS)]
  Queue --> Consumers[Worker consumers]
  Consumers --> Scan
  Consumers --> Core
  Consumers --> Objects
  Consumers --> AI[OpenAI]
  Web -->|in-process locally/development| Local[Discovery adapters]
  Web -->|signed internal HTTP in staging/production| Service[Discovery service: one replica]
  Local --> APIs[MusicBrainz / Spotify]
  Service --> APIs
```

Scan/core are separate schemas/roles in one physical database, not separately
hosted services. They have no cross-schema runtime grants or foreign keys.
The same worker executable hosts the logical consumers with role-scoped handles.
See [the data view](03-data-architecture.md).

## Code boundaries

Apps depend on contracts, domain, and adapter packages. Provider packages may
depend on contracts/domain. Domain never depends on apps, web frameworks,
databases, or queues. See [AGENTS.md](../../AGENTS.md#architectural-boundaries)
for the package ownership map and import conventions.

## Local deployment

```mermaid
flowchart LR
  subgraph Host[Developer workstation]
    Web[Next.js]
    Worker[Node.js worker]
    subgraph Compose[Docker Compose]
      DB[(PostgreSQL 17: scan/core)]
      Redis[(Redis 8)]
      MinIO[(MinIO)]
    end
    Web --> DB
    Web --> MinIO
    Worker --> DB
    Worker --> Redis
    Worker --> MinIO
  end
  Web --> Catalog[MusicBrainz / Spotify]
  Worker --> AI[OpenAI when configured]
```

[Local setup](../guides/local-development.md) uses a development identity.
Cloud deployments use SQS and Clerk; staging/production run discovery remotely.
See [cloud deployment](04-target-production.md) for the implemented AWS tiers.

## Trust boundaries

| Boundary           | Control                                                                       |
| ------------------ | ----------------------------------------------------------------------------- |
| Browser to web     | Server-side identity, per-user authorization, idempotent mutations            |
| Browser to storage | Short-lived object-scoped signed operations; no unrestricted credentials      |
| Upload to analysis | Readback, decoded image validation, checksum/size checks, bounded derivatives |
| Database to queue  | Transactional outbox, deterministic publication identity, retryable delivery  |
| Worker to AI       | Validated private images, structured output, domain review rules, audit trail |
| Web to discovery   | Signed caller/user tokens for remote adapters; provider rate limits/cache     |
| Scan to core       | Versioned events, inbox deduplication, completion projection                  |

## Current quality attributes

Accepted work survives browser refreshes and queue outages because PostgreSQL
owns durable state. Idempotency limits duplicate effects. Model/prompt versions,
source/crop provenance, attempts, corrections, and usage remain auditable.
Quotas and bounded concurrency limit spend. Remaining physical-device, private
AI, and operational acceptance evidence is tracked in the roadmap, not implied
by these implementation controls.
