# Deployment and rollback

**Type: runbook entry point. Scope: application artifacts and platform ownership.**
Prerequisites for live work: GitHub/AWS access, current platform runbooks,
configured environment variables/secrets, required approvals, and verified image
artifacts. Never operate against the frozen application-repository Terraform or
deploy workflow copies.

## Ownership and environment selection

[vinylhound-platform](https://github.com/jessig1/vinylhound-platform) owns all four
Terraform roots, state, Kubernetes definitions, and deployment/deactivation
writes (ADR-0031). This repository owns application source, Dockerfiles,
validation, and immutable image builds. Start from the platform README and
inspect its current workflow inputs before dispatch.

| Tier        | Runtime                                                                       | Resting state                                       |
| ----------- | ----------------------------------------------------------------------------- | --------------------------------------------------- |
| Development | API Gateway/Next.js Lambda, event-driven workers, external PostgreSQL, SQS/S3 | Available with compute scaling to zero              |
| Staging     | ALB/ECS web/worker/discovery, Aurora, SQS/S3                                  | Inactive JIT compute; persistent data retained      |
| Production  | CloudFront/WAF/private ALB/EKS, Aurora, SQS/S3                                | Inactive JIT compute/edge; persistent data retained |

## Development delivery

A push to `main` runs **Build development images** when configured. It validates
and publishes images, then dispatches the platform deployment only when
`PLATFORM_DISPATCH_TOKEN` is configured. See
[issue #53](https://github.com/jessig1/vinylhound_new/issues/53) for the outstanding
configuration gate. Neither a push nor a green image build proves deployment.
Follow the downstream platform run for the same SHA and image digests.

The frozen `deploy-development.yml` here is not an active writer. Platform
runtime injection reads Secrets Manager; after rotating a runtime secret,
redeploy/re-inject it with the current platform procedure and verify the affected
function. Never print secret values into logs or issue evidence.

## Staging, production, and rollback

1. Select the intended application commit and verified digest artifacts.
   Use the platform staging workflow to activate, migrate, deploy, smoke-test,
   and verify the service-specific digests. Check full scan/confirmation behavior,
   not just process liveness.
2. Production promotes staging-verified artifacts and requires its protected
   environment approval and TTL selection. It never rebuilds the promoted image.
3. Verify the exact deployed SHA/digests and latest workflow attempt, inspect
   health/readiness and the user flow, and retain sanitized evidence in the task
   issue. Keep manual gates open until evidence exists.
4. Return JIT environments to their inactive state and verify compute/edge
   removal. Normal deactivation drains work; persistent data is retained.

Migrations run before service rollout and must remain compatible with the prior
image. Normal rollback redeploys known-good digests without reversing migrations.
The tested down paths for 021/022 are exceptional; follow
[database rollback](database-rollback.md) before using them. Newer forward-only
migrations require an explicit recovery plan, not an assumed automatic down path.

Before first deployment, populate the secret containers specified by the owning
platform root. Keep database/provider secrets out of Terraform variables,
GitHub issue text, and application/browser configuration. Apply environment
checks such as [the crop provenance preflight](https://github.com/jessig1/vinylhound_new/issues/52)
using its acceptance evidence rather than inferring readiness from PR merge.

## Just-in-time lifecycle

Production TTL teardown and staging deactivation are operated in the platform
repository. Verify its schedule, activation markers, concurrency controls, and
budget gates. Before normal production teardown, stop web admission, then run
`npm run ops:drain-check` through the worker until PostgreSQL/SQS work drains.
`npm run ops:reconcile-queue` can republish database-authoritative queued work;
delivery remains idempotent. Protected data resources are not ordinary teardown
targets. Decommissioning requires an explicit reviewed plan.

## Emergency production deactivation inputs (issue #10 hardening)

`deactivate-environment.yml`'s `skip_activation_check` and `stale_lock_id`
`workflow_dispatch` inputs are an emergency escape hatch added during the
[issue #9](https://github.com/jessig1/vinylhound_new/issues/9) incident
(2026-09-07), when the SSM `/vinylhound/production/active` flag and real AWS
state drifted out of sync after a crashed run's OIDC session expired
mid-teardown. This section is the runbook [issue #10](https://github.com/jessig1/vinylhound_new/issues/10)
asked for, since there is no existing pattern in this repository for testing
workflow YAML logic directly.

**When to use `skip_activation_check`**: only when `deactivate-environment.yml`'s
normal path (both the hourly `schedule` and a plain `workflow_dispatch`) is
reporting production as already inactive while the AWS Console shows
EKS/ALB/CloudFront/WAF/NAT still live. Confirm this mismatch directly
(`aws ssm get-parameter --name /vinylhound/production/active`, `aws eks
list-clusters`) before dispatching — this input bypasses the SSM gate
entirely, not just a slow check.

**When to use `stale_lock_id`**: only after confirming no other production
Terraform operation is in flight. The `production-platform` concurrency
group already serializes every GitHub Actions run of `deploy-production.yml`
and `deactivate-environment.yml` against each other, so the only real race
this input can hit is a `terraform apply`/`plan` run from someone's own
machine against the same backend key
(`environments/production.tfstate`) outside GitHub Actions entirely. Ask
before force-unlocking if there's any doubt; `terraform force-unlock` on a
live lock does not stop the apply holding it, it only lets a second,
conflicting apply start.

The emergency path attempts a bounded best-effort Kubernetes drain before
forced teardown. Inspect the owning platform workflow before use; do not assume
a failed drain or a stale activation marker proves it is safe to discard work.
SSM activation markers and Terraform state can disagree after interrupted runs.
Keep incident evidence and verify resources, state locks, and final deactivation.
