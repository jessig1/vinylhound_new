# Operations runbook

**Type: navigation.** Deployment and state writes are sole-owned by
[vinylhound-platform](https://github.com/jessig1/vinylhound-platform).
The `infra/` and disabled deployment workflow copies here are retained references.
Read current platform runbooks before any cloud action.

| Task                                                         | Current guide                                        |
| ------------------------------------------------------------ | ---------------------------------------------------- |
| Deploy, deactivate, or roll back an image                    | [Deployment](operations/deployment.md)               |
| Reverse the exceptional scan/core schema cutover             | [Database rollback](operations/database-rollback.md) |
| Diagnose, restore, review quotas, or clean abandoned uploads | [Monitoring and recovery](operations/monitoring.md)  |
| Review earlier inventories or measurements                   | [Historical evidence](history/README.md)             |

The headings below preserve existing links. Dated evidence is not a live
procedure or a claim that an environment is healthy.

## AWS topology

See [the dedicated document](operations/deployment.md#ownership-and-environment-selection).

## Resource tagging

See [the dedicated document](operations/monitoring.md#resource-tagging).

## Just-in-time lifecycle

See [the dedicated document](operations/deployment.md#just-in-time-lifecycle).

## Deployment and rollback

See [the dedicated document](operations/deployment.md).

<a id="bootstrap"></a>
<a id="development"></a>
<a id="environment-staging"></a>
<a id="production"></a>
<a id="cross-cutting-ecr-the-digest-promotion-contract-and-locking"></a>
<a id="persisted-attempts-local-development-database"></a>
<a id="api-requests-and-upload-timing-live-development-lambda-real-traffic"></a>
<a id="queue-age-reuse-native-sqs-metrics-add-nothing"></a>
<a id="telemetry-retention-and-cost"></a>

## Platform delivery inventory (P4.3 Task 2)

See [the dedicated document](history/platform-transfer-2026-09.md).

## Emergency production deactivation inputs (issue #10 hardening)

See [the dedicated document](operations/deployment.md#emergency-production-deactivation-inputs-issue-10-hardening).

## Scan/core schema and role rollback (P4.2 Task 7, ADR-0030)

See [the dedicated document](operations/database-rollback.md).

## Backup and restoration

See [the dedicated document](operations/monitoring.md#backup-and-restoration).

## Monitoring and alerts

See [the dedicated document](operations/monitoring.md#monitoring-and-alerts).

## Abuse and spend controls

See [the dedicated document](operations/monitoring.md#abuse-and-spend-controls).

## Abandoned uploads

See [the dedicated document](operations/monitoring.md#abandoned-uploads).

## AWS telemetry and budget

See [the dedicated document](operations/monitoring.md#aws-telemetry-and-budget).

## Persistent spend inventory (pre-P3.5)

See [the dedicated document](history/performance-cost-2026-09.md).

## Reconciled monthly budget (P3.5 Task 1, 2026-09-17)

See [the dedicated document](history/performance-cost-2026-09.md).

## Reconciled performance and cost signals (P3.5 Task 3, 2026-09-18)

See [the dedicated document](history/performance-cost-2026-09.md).

## Deterministic-stub versus capped live run, and worker concurrency (P3.5 Task 4, 2026-09-18)

See [the dedicated document](history/performance-cost-2026-09.md).

## Affected-workspace build/test selection (P3.5 Task 5, 2026-09-18)

See [the dedicated document](history/performance-cost-2026-09.md).
