# Platform transfer inventory: September 2026

**Type: historical evidence.** This preserves the inventory assembled during
P4.3, including pre-transfer ownership and later amendments. It is not a live
operator runbook. All four roots and deploy/deactivation writers now belong to
[vinylhound-platform](https://github.com/jessig1/vinylhound-platform). Start with
[current deployment guidance](../operations/deployment.md) and verify its current
platform workflows before acting. Paths in code spans refer to the original
application checkout unless explicitly noted.

## Platform delivery inventory (P4.3 Task 2)

Full accounting of the four Terraform roots' backend keys, locks, IAM trust,
configuration, and owning workflows, verified against source (not just
ADR-0031's own "current state" summary, which itself says it is a starting
point, not a completed inventory). See
[ADR-0031](../decisions/0031-platform-delivery-repository-split.md) for the
target shape this inventory feeds into (P4.3 Task 3's actual repository
split) and `docs/roadmap/p4.3-platform-delivery.md` for the task itself.

### bootstrap

- **Backend**: as of 2026-09-22, `s3` — bucket `vinylhound-tf` (its own
  output, self-referential since bootstrap creates this bucket), key
  `bootstrap/terraform.tfstate`, region `us-east-1`, hardcoded directly in
  `infra/terraform/bootstrap/versions.tf` rather than supplied via
  `-backend-config` at init time like the other three roots, since bootstrap
  has no workflow to inject it. **Before this date it had no backend block
  at all** — this checkout had accumulated real AWS resources (OIDC
  provider, IAM roles, ECR repos, the state bucket itself) with no matching
  local state file anywhere, discovered and recovered during P4.3 Task 3
  preparation by importing all 21 bootstrap-owned resources into a fresh
  local state, then migrating that local state into the new S3 backend
  (`terraform init -migrate-state`) once real applies were unblocked (see
  `docs/HANDOFF.md`'s 2026-09-22 entries for the full recovery procedure).
  Still applied only manually, with an AWS administrator identity
  (`infra/terraform/bootstrap/README.md`) — **no workflow ever plans or
  applies bootstrap**; `platform.yml`'s `terraform` job only runs `init
-backend=false` + `validate` (syntax-only) against it.
- **Locking**: native S3 lockfile (`use_lockfile = true`), same mechanism as
  the other three roots, key `bootstrap/terraform.tfstate.tflock` in the same
  shared bucket. Before the 2026-09-22 migration this was N/A (local state,
  single human operator, no possibility of a second concurrent writer).
- **IAM / OIDC trust** — bootstrap/main.tf defines every role in the account:
  - GitHub OIDC provider (`aws_iam_openid_connect_provider.github`,
    audience `sts.amazonaws.com`), subject prefix
    `repo:jessig1@13804284/vinylhound_new@1345526931`
    (`github_oidc_subject_prefix`, validated to start with `repo:`).
  - `vinylhound-github-plan`: trusted for `${prefix}:pull_request` and
    `${prefix}:ref:refs/heads/main` (the latter currently unused — no
    workflow assumes this role on a `main` push today, only on
    `pull_request`). Grants AWS-managed `ReadOnlyAccess` plus
    `s3:PutObject`/`s3:DeleteObject` on
    `${state_bucket_arn}/environments/*.tfstate.tflock` — a single wildcard
    covering all three non-bootstrap roots' lock objects, i.e. lock-write
    permission is shared/ungated per-root even though each root's lock
    object is distinct by key. In practice only ever used against the
    `environment` (staging) root (`platform.yml`'s `terraform-plan` job).
  - `vinylhound-github-<env>-deploy` (`for_each` over development/staging/
    production): each trusted only for its own exact GitHub Environment
    subject (`${prefix}:environment:<env>`, `StringEquals`). All three share
    one identical, broad inline policy (`ec2:*`, `ecs:*`, `eks:*`, `ecr:*`,
    `lambda:*`, `rds:*`, `s3:*`, `secretsmanager:*`, `iam:*Role*`/`*Policy*`
    actions, ... on `Resource = "*"`) — the one-axis-only narrowing
    ADR-0031 already flags for its own two-axis fix.
- **Configuration**: `variables.tf` — `aws_region` (default us-east-1),
  `terraform_state_bucket` (required), `github_oidc_subject_prefix`,
  `create_github_oidc_provider`. `outputs.tf` — `terraform_state_bucket`,
  `ecr_repository_urls` (web/worker/worker-lambda/discovery),
  `github_plan_role_arn`, `github_deploy_role_arns` (map). These four
  outputs must be hand-seeded as GitHub repository/environment variables
  after every bootstrap apply (README).
- **Owning workflow**: none applies it; `platform.yml` validates its syntax
  only.

### development

- **Backend**: `backend "s3" {}` with only `use_lockfile = true` and
  `encrypt = true` in the file — bucket/region/key supplied at `terraform
init` time by `deploy-development.yml`'s "Initialize state" step:
  `bucket=${{ vars.TF_STATE_BUCKET }}`, `region=us-east-1`,
  `key=environments/development.tfstate`. No `backend.hcl.example` exists
  for this root (CI-init-only).
- **Locking**: Terraform's native S3 lockfile (Terraform ≥1.10), not
  DynamoDB — there is no DynamoDB table anywhere under `infra/` (confirmed
  by repository-wide search). The lock is the `.tflock` object next to this
  root's own state key in the shared state bucket.
- **IAM / OIDC trust**: `vinylhound-github-development-deploy`
  (`environment: development`), used for **both** the ECR image pushes
  (`web`, `worker-lambda`) and the Terraform apply — i.e. a plain `docker
push` runs under the same broad, `Resource = "*"` policy as the Terraform
  apply, the over-grant ADR-0031's narrower application-repository role is
  meant to fix.
- **Configuration**: `variables.tf` — `aws_region`, `domain_name`,
  `hostname`, `web_image`/`worker_lambda_image` (digest-pinned), `deployment_version`,
  `runtime_configured` (gates secret-dependent resources until injected),
  `budget_alert_email`. `outputs.tf` — `application_url`, Lambda function
  names, `image_bucket`, six queue/DLQ URLs, `runtime_secret_arns` (map),
  consumed by a post-apply `aws lambda update-function-configuration` step
  that reads Secrets Manager directly (Terraform never sees secret values).
- **Owning workflow**: `deploy-development.yml` only — triggers `push` to
  `main` and `workflow_dispatch`, chained off `ci.yml` via a same-repository
  `workflow_call` (the mechanism ADR-0031's split replaces with a
  cross-repository `repository_dispatch`). Concurrency group
  `development-platform`. Also validated (syntax-only) by `platform.yml`.

### environment (staging)

**As of 2026-09-23, this root's writer transferred to
[vinylhound-platform](https://github.com/jessig1/vinylhound-platform)** —
the inventory below describes the pre-transfer state (still accurate for
the backend key, locking, and configuration, which are unchanged) except
where noted. `vinylhound_new`'s own `deploy-staging.yml` is now frozen
(disabled) and `platform.yml`'s `terraform-plan` job is guarded with
`false &&`; both are kept for reference/rollback only. See
`docs/roadmap/p4.3-platform-delivery.md`'s Task 3 entry for the full
transfer record, including two real bugs (a missing `servicediscovery:*`
IAM permission and a missing `--experimental-transform-types` flag on ECS
command overrides) found and fixed while getting the real cutover deploy to
succeed — the first real deploy staging has ever completed for P4.1's
discovery service and P4.2 Task 7's scan/core split.

- **Backend**: `backend "s3" {}`, same `use_lockfile`/`encrypt`-only shape.
  The only root with a `backend.hcl.example` (for local use), but its
  placeholder key comment ("replace-with-staging-or-production") is stale —
  `variables.tf` hard-validates `var.environment == "staging"` only; the
  `production.tfstate` key belongs exclusively to the separate `production`
  root. In CI, two different workflows initialize this root against the
  same key (`environments/staging.tfstate`, same bucket): `platform.yml`'s
  `terraform-plan` job and `deploy-staging.yml`'s apply.
- **Locking**: Terraform native S3 lockfile, same shared bucket, key
  `environments/staging.tfstate`.
- **IAM / OIDC trust**: two roles touch this root.
  - `vinylhound-github-plan`, used by `platform.yml`'s `terraform-plan` job
    (plan only, never apply) — gated on `pull_request` events from a
    same-repository head, but notably this job sets **no `environment:`
    block**, so it bypasses GitHub Environment protection rules (required
    reviewers, wait timers) that every deploy job gets.
  - `vinylhound-github-staging-deploy` (`environment: staging`), used by
    `deploy-staging.yml` for the full build/push/apply/migrate/deploy/
    verify/promote sequence.
  - **Correction to ADR-0031's Context section**: that ADR states
    "`platform.yml` validates/plans all four Terraform roots on PRs." Only
    half true — `platform.yml`'s `terraform` job runs `validate` (syntax
    only, `-backend=false`, no state) against all four roots, but its
    separate `terraform-plan` job runs an actual `terraform plan` against
    **only** this root. There is no automated real plan for bootstrap,
    development, or production.
- **Configuration**: `variables.tf` — `environment` (locked to
  `"staging"`), `environment_active` (the scale-to-zero switch, default
  false), `deploy_services` (requires `environment_active`), `vpc_cidr`,
  `domain_name`/`hostname`, `web_image`/`worker_image`/`discovery_image`
  (digest-pinned only when active), `database_max_acu` (0.5-8, default 2),
  and the app cost-guard knobs (`user_daily_analysis_limit`,
  `user_active_scan_limit`, `user_monthly_spend_limit_usd`,
  `scan_cost_reservation_usd`). `outputs.tf` — `application_url` (null
  unless active), `environment_active`, `ecs_cluster_name`,
  `db_cluster_identifier`, `runtime_secret_arns` (map, including
  `scan_database_url`/`core_database_url` since P4.2 Task 7).
- **Owning workflows**: `platform.yml` (`terraform-plan`, PR-triggered,
  plan only); `deploy-staging.yml` (`workflow_dispatch` only, no push
  trigger, concurrency group `staging-platform`).

### production

**As of 2026-09-24, production is sole-owned by
[vinylhound-platform](https://github.com/jessig1/vinylhound-platform).** Platform run
`35944530419` provisioned EKS/CloudFront, configured Kubernetes, migrated the
database, rolled out all three services, and passed both public health checks;
the normal application-repository deactivation run `35946002486` then drained
work and returned the environment to its inactive resting state. The rehearsal
fixed issue #8: the ALB must allow the CloudFront origin-facing managed prefix
list, not merely the VPC CIDR. It also caught and synced a stale platform copy
of the migration Job's `--experimental-transform-types` flag.

The production deploy role now trusts only the platform repository's
environment-scoped OIDC subject. Scheduled/manual deactivation moved there,
and both application-repository production workflows are manually disabled
and denied by IAM. Cutover verification run `35999817780` authenticated from
the platform repository, observed the inactive environment, and exited without
an apply. See `docs/roadmap/p4.3-platform-delivery.md` for the full evidence.

- **Backend**: `backend "s3" {}`, same shape, no `backend.hcl.example`.
  Three workflow steps initialize it against the same key
  (`environments/production.tfstate`, same bucket): `deploy-production.yml`,
  and `deactivate-environment.yml`'s two paths (normal and
  `skip_activation_check`-forced).
- **Locking**: Terraform native S3 lockfile, same bucket, key
  `environments/production.tfstate`. The only root with a documented manual
  unlock runbook step (`stale_lock_id` input, `terraform force-unlock
-force`, `deactivate-environment.yml`) — see [issue #9](https://github.com/jessig1/vinylhound_new/issues/9)
  for the incident that motivated it.
- **IAM / OIDC trust**: `vinylhound-github-production-deploy` only, used by
  both `deploy-production.yml` (`environment: production`) and
  `deactivate-environment.yml` (`environment: production`). No plan role is
  ever used against production.
- **Out-of-Terraform state, not mentioned by ADR-0031**: SSM parameters
  `/vinylhound/production/active` and `/vinylhound/production/expires-at`
  gate activation/deactivation decisions independently of Terraform's own
  `environment_active` variable and independently of the state lock — a
  real operational coupling a future platform-repository split has to
  preserve, since it is account/region-global state read by both deploy
  workflows.
- **Configuration**: `variables.tf` — `aws_region` (locked to `us-east-1`
  so the CloudFront certificate stays valid), `environment_active`,
  `vpc_cidr`, `domain_name`/`hostname`, `kubernetes_version` (nullable),
  `database_max_acu` (0.5-16, default 4), the same cost-guard knobs as
  staging. `outputs.tf` — `application_url`, `environment_active`,
  `eks_cluster_name` (null unless active), `db_cluster_identifier`,
  `database_ca_base64` (sensitive RDS CA bundle), `runtime_secret_arns`
  (map), and a sensitive `kubernetes_runtime` object bundling the values
  `kubectl create configmap` needs.
- **Owning workflows** (in `vinylhound-platform`): `deploy-production.yml` (`workflow_dispatch` only,
  requires `commit_sha`/`ttl_hours`/`break_glass` inputs);
  `deactivate-environment.yml` (hourly `schedule` plus `workflow_dispatch`
  with `force`/`skip_activation_check`/`stale_lock_id` escape-hatch
  inputs — see [issue #10](https://github.com/jessig1/vinylhound_new/issues/10)
  for the unreviewed-hardening tracking on those inputs). Both share
  concurrency group `production-platform`, so they cannot run concurrently.

### Cross-cutting: ECR, the digest-promotion contract, and locking

- **ECR repositories** (`bootstrap/main.tf`): `vinylhound-web`,
  `vinylhound-worker`, `vinylhound-worker-lambda`, `vinylhound-discovery`,
  all `image_tag_mutability = "IMMUTABLE"`, scan-on-push, AES256 encryption.
  (`vinylhound-discovery` was missing from the real account until the
  2026-09-22 bootstrap apply below created it — config had included it in
  the `for_each` since at least P4.1, but bootstrap had never been
  re-applied since; real drift, not a design change.)
  Lifecycle policy retains only the newest 20 images by count per
  repository — a latent interaction with the promotion contract below that
  ADR-0031 does not discuss: past 20 accumulated tags, an older
  `staging-passed-<sha>` tag could in principle be expired before it is
  promoted. Not observed in practice; worth keeping in mind if promotion
  cadence ever slows relative to build cadence.
- **Digest-promotion contract, exact tags**: `${sha}` (development only,
  produced/consumed within `deploy-development.yml`); `${sha}-staging`
  (produced by `deploy-staging.yml`'s build/push steps, idempotent via an
  `aws ecr describe-images` existence check before rebuilding);
  `staging-passed-${sha}` (produced by `deploy-staging.yml` only after the
  post-deploy smoke test passes, by re-tagging the exact same digest via
  `aws ecr put-image`; consumed by `deploy-production.yml`'s
  `--image-ids imageTag=staging-passed-<commit_sha>` resolution). Production
  never builds an image.
- **No DynamoDB lock table exists anywhere in this repository.** All
  locking is Terraform's native S3 lockfile feature, sharing one state
  bucket (bootstrap's `terraform_state_bucket` output) with per-root
  `.tflock` objects keyed by each root's own state key.

## Scan/core schema and role rollback (P4.2 Task 7, ADR-0030)

Migration `021_scan_core_schema_split.sql` (additive: two schemas, two roles,
the `library_items.confirmed_release` backfill, the `scan.account_deletions`
backfill) and `022_scan_core_writer_switch.sql` (drops the eight FKs the
schema/role split made unenforceable across the boundary) both carry a real
`-- Down Migration` section, verified by driving it against seeded in-flight
state rather than an empty database. **Re-verified end to end (P4.3 Task 4,
2026-09-23) against the local dev database's own real, accumulated data**
(not a fresh/empty database — 49 scans, 2187 outbox messages, 4921 library
items already present from months of prior local testing) using the new
`apps/worker/dist/rollback.js` tooling itself, the same code path a deployed
environment now uses:

1. Seed one `pending` `scan_confirmations` row, one undelivered
   `scan.confirmed.v1` `outbox_messages` row, one undelivered
   `confirmation_receipts` row, and one account with `deletion_requested_at`
   set — the same shapes `packages/database/src/schema.integration.ts`'s own
   test suite seeds for the pipeline's other tests. **2026-09-23 re-run**:
   seeded through the real `confirmScan`/`processScanConfirmation` repository
   functions directly (not hand-written SQL, to guarantee every FK/shape
   constraint is genuinely satisfied), confirmed via direct query before
   proceeding.
2. **Local dev checkout**: `npx node-pg-migrate down --count 1
--migrations-dir packages/database/migrations --migrations-table
vinylhound_migrations` (from `packages/database`, or with
   `--migration-dir`/table flags adjusted for the repo root). **A deployed
   environment** (staging/production) has no `npx` and no dev dependencies
   in its runtime image (P4.3 Task 4: found this gap live, since this
   runbook had only ever been driven from a local checkout before) — use
   `bash scripts/aws/run-worker-command.sh rollback 1` instead, which runs
   the same reversal through `apps/worker/dist/rollback.js`
   (`rollbackDatabaseMigrations` in `packages/database/src/migrations.ts`,
   reusing `runDatabaseMigrations`'s own SSL-aware connection options rather
   than re-deriving TLS setup for a bare CLI invocation). Either path
   reverses `022` alone: the eight FKs come back `NOT VALID` (a row orphaned
   while they were absent must not make the rollback itself fail) and the
   three replacement indexes are dropped. Confirm zero rows were lost, then
   run `ALTER TABLE ... VALIDATE CONSTRAINT <name>` for each of the eight
   once you have reconciled any row that would fail it (in practice, none
   should: the FKs these replace were already unenforced in the direction
   that matters for as long as 022 was live). **Now built for a deployed
   environment** too: `bash scripts/aws/run-worker-command.sh validate-fks`
   runs `apps/worker/dist/validate-fks.js`
   (`validateScanCoreForeignKeys` in `packages/database/src/migrations.ts`,
   same admin connection as migrate/rollback — table ownership, not the
   scan-/core-scoped app roles, is what `VALIDATE CONSTRAINT` needs) and
   reports a per-constraint `valid`/`error` result rather than stopping at
   the first failure, so an operator can see exactly which of the eight
   still have a real violation to reconcile. **2026-09-23 re-run**:
   `apps/worker/dist/rollback.js 1` reversed `022` cleanly against the local
   dev database's real data with zero row-count change across every table.
   All eight FKs came back `NOT VALID`, confirmed directly against
   `pg_constraint`. Validating all eight found exactly four failures — real,
   pre-existing orphaned rows from unrelated prior local testing (one scan
   with an orphaned copy/library-item/release triple, six scans whose user
   had since been fully deleted), traced and confirmed unrelated to the
   freshly-seeded drill data, which validated cleanly wherever exercised.
   This is the same shape of result the original local drill found (some
   real accumulated rows genuinely can't validate) — proof the `NOT VALID`
   design choice is load-bearing, not defensive-programming theater.
3. A second `--count 1` (local) / `rollback 1` (deployed) call reverses
   `021` too, once the FK validation above is done — deliberately a second,
   separate call rather than `--count 2`/`rollback 2` in one shot, so there
   is a real inspection point between reversing `022` and `021`. Both
   schemas move back to `public`,
   `library_items.confirmed_release` and `scan.account_deletions` are
   dropped, and every `search_path` resets. The two roles are left in place
   (they own nothing; the next forward `npm run db:migrate` re-`ALTER`s them
   harmlessly). **2026-09-23 re-run**: confirmed both tables' schema moved to
   `public` and every other table's row count matched exactly (49 scans,
   2187 outbox messages, 4921 library items, unchanged). **Real finding: this
   step is not fully loss-free.** `021`'s down migration unconditionally
   `DROP TABLE IF EXISTS scan.account_deletions`, and its up migration only
   repopulates it from `core.users` rows that currently have
   `deletion_requested_at` set. A tombstone for an account whose deletion had
   already **fully completed** before the rollback (its `core.users` row
   already gone, by design — ADR-0018's "removed means unconfirmed" audit
   record) has no source row left to re-derive it from, so it is
   permanently lost across a rollback/roll-forward cycle even though no
   currently in-flight data was touched. Confirmed directly: the local dev
   database had 3 `scan.account_deletions` rows before this drill (from
   unrelated prior sessions' completed-deletion testing) and 1 after a full
   rollback + forward re-apply (only the drill's own still-pending deletion
   survived). This was never exercised by the original local drill, whose
   seeded deletion request was itself still pending when it checked the
   table. Not fixed this session — flagged here and in
   `docs/decisions/0030-scan-core-physical-split.md` for the maintainer's
   own judgment on whether it matters (this table appears to be an internal
   audit aid, not user-facing state, but the loss is real and worth a
   conscious call, not a silent gap).
4. Run the seeded in-flight confirmation through `reconcileScanConfirmation`
   against the rolled-back, single-schema database using the pre-cutover
   (single-connection) code path — it must still complete and the library
   item must still appear. This is the concrete proof behind the roadmap's
   "test rollback with in-flight events and reconciliation": the recovery
   mechanism the async pipeline already relies on (ADR-0028) also recovers
   correctly on the far side of an emergency rollback, not just going
   forward. **In a deployed environment this step needs a real pre-cutover
   application image already available** (P4.3 Task 4 found staging has
   none — its first-ever successful real deployment was the cutover itself,
   so there was nothing pre-cutover to have deployed) — build one before
   attempting this step there, e.g. via `build-staging-images.yml` at the
   commit immediately before `021`/`022` were added
   (`git log --oneline --diff-filter=A -- packages/database/migrations/021_scan_core_schema_split.sql`'s
   parent). **That workflow cannot be dispatched against this commit
   directly**: `vinylhound-github-ecr-push`'s OIDC trust (ADR-0031's
   narrowing) is scoped to `ref:refs/heads/main` only, so a temporary branch
   at the pre-cutover commit gets `Not authorized to perform
sts:AssumeRoleWithWebIdentity` even with the current workflow file added —
   confirmed live, not by inspection. Correctly rejected: widening that
   trust for a one-off would undo the hardening this project did. Instead,
   build and push with a local `docker buildx build --platform linux/arm64
... --push` per service (`Dockerfile.web`/`Dockerfile.worker`/
   `Dockerfile.discovery`), authenticated with an AWS administrator identity
   via `aws ecr get-login-password`, from a checkout of the pre-cutover
   commit — the same "human administrator, not a workflow" pattern
   `bootstrap` already uses, appropriate here since this is a one-off
   historical image outside the normal build pipeline's own scope. This
   step is straightforward against a local checkout, which just runs
   whatever commit is checked out directly, no image involved.
   **2026-09-23 re-run**: used a `git worktree add` checked out at that
   parent commit (`160073a9cd158aba89fc421153b89d1c9557549a`) as a
   subdirectory of the main checkout (so its bare-specifier imports still
   resolve node_modules by walking up, without a separate `npm install`) —
   called the pre-cutover `reconcileScanConfirmation(db, ...)` (its old,
   single-`Database`-argument signature) directly against the rolled-back
   database. It completed the drill's seeded confirmation end to end: status
   moved from `pending` to `completed`, and a real library item/copy were
   created. Concrete proof the recovery mechanism (ADR-0028) still works on
   the far side of an emergency rollback, exactly as this runbook always
   claimed, now actually exercised rather than only designed.
5. Re-apply `npm run db:migrate` (forward) and confirm the
   `library_items.confirmed_release` backfill is idempotent — re-running the
   `UPDATE ... FROM scan_confirmations` a second time must leave every row
   unchanged. **2026-09-23 re-run**: forward migration re-applied cleanly;
   every table's row count matched the pre-rollback snapshot exactly except
   `scan.account_deletions` (see step 3's finding above).

**Never roll back `022` alone while any application instance is still running
code written for the post-cutover (two-connection) shape** — that code no
longer performs the single-transaction account deletion or confirmation
writes the restored FKs assume, so a rollback must always pair with
redeploying the pre-Task-7 application image at the same time, exactly like
any other schema/application coupled release.
