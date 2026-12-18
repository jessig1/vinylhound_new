# Target production architecture

**Type: reference. Status: implemented cloud design, activated on demand.**
This filename is retained for existing links. The earlier Cognito/Redis/Fargate
proposal has been replaced by accepted runtime and identity decisions:
[ADR-0013](../decisions/0013-clerk-authentication.md),
[ADR-0016](../decisions/0016-tiered-aws-runtime-and-sqs.md), and
[ADR-0031](../decisions/0031-platform-delivery-repository-split.md).
An implemented topology does not prove it is currently active or healthy.

## Deployment view

```mermaid
flowchart TB
  User[Browser] --> Dev[Development: API Gateway + Next.js Lambda]
  User --> Stage[Staging: ALB + ECS web]
  User --> Edge[Production: CloudFront + WAF]
  Edge --> ALB[Private ALB via VPC origin]
  ALB --> EKS[EKS web / worker / discovery]
  Stage --> ECS[ECS worker / discovery]
  Dev --> DevData[(External PostgreSQL / SQS / S3)]
  Stage --> StageData[(Aurora / SQS / S3)]
  ECS --> StageData
  EKS --> ProdData[(Aurora / SQS / S3)]
  User --> Identity[Clerk]
  Build[Application repo: validated image builds] --> ECR[(Immutable ECR images)]
  ECR --> Platform[Platform repo: deployment and state]
  Platform --> Dev
  Platform --> Stage
  Platform --> EKS
```

Development also uses SQS analysis/confirmation consumers and scheduled outbox
publication. Staging and production use standalone discovery; development keeps
adapters in process. Production's EKS, NAT, ALB, edge, and application DNS are
removed when inactive; persistent data and recovery metadata remain.

## Identity and authorization

Clerk sessions map to internal user UUIDs. Repository queries enforce ownership;
internal discovery calls also verify signed caller/user tokens. Browsers receive
short-lived object-scoped operations, never storage or provider credentials.
See [security](../SECURITY.md) and [authentication](../ARCHITECTURE.md#authentication).

## Production responsibilities

| Owner                  | Responsibility                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| Application repository | Source, contracts/migrations, validation, Dockerfiles, service image builds/scans                       |
| Platform repository    | Terraform/state, IAM deploy roles, runtime secrets injection, Kubernetes, deploy/deactivation workflows |
| Maintainer/operator    | Account setup, protected deployment approval, manual rehearsals and evidence, incident decisions        |

Deploy only immutable verified artifacts, check migrations against the previous
image, and retain rollback digests. Use the [operations index](../OPERATIONS.md)
and current platform runbooks rather than frozen application deploy workflows.

## Scaling model

Web/worker scaling is bounded by the environment's configured limits, provider
concurrency, and budget. Discovery stays at one replica with a stop-then-start
rollout until a shared coordination substrate is selected (ADR-0026).
Scan/core retain one physical database with separate schemas/roles; an additional
database or hosting platform requires a new measured decision.

## Availability and recovery targets to define

Verify budget, retention, recovery, quota, and rollout gates against the
[security policy](../SECURITY.md), [operations guidance](../OPERATIONS.md), and
[roadmap](../ROADMAP.md). Open manual issues remain acceptance work even when
runtime definitions exist. This portfolio deployment claims no uptime SLA.

## Decisions still required

New choices include future recognition reuse, classifier/embedding adoption,
and any change to coordination or persistence boundaries. AWS, Clerk, SQS, and
the platform repository are already accepted decisions; do not re-propose them
as missing foundation work. See [the evolution plan](05-evolution-plan.md).
