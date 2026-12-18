# Security and privacy

**Type: reference.** See the [documentation index](README.md) for related tasks.

## Data classification

Album photos are user content. They may unintentionally include faces, addresses, receipts, reflections, geolocation EXIF, or other private material. API keys, session tokens, signed URLs, and storage credentials are secrets. Collection and wishlist data are private by default.

Automatic camera capture retains the full accepted frame privately, including
its background, and a linked cover crop. The crop feeds analysis and the
thumbnail; neither raw object has a public URL. A manually captured or uploaded
photo uses its full image for analysis. A camera capture uploads at once but is
not submitted for analysis until its five-second undo window ends. Undo
cancels the scan. As with any canceled scan, its private image objects have no
public URL and remain stored until account deletion; deleting them on cancel is
an open follow-up. Server derivatives strip metadata; uploaded originals may
retain metadata supplied by the device or file.

Each image row also records its capture method and a 64-bit perceptual hash
of the analysis image (ADR-0035). The hash correlates repeat captures without
retaining extra pixels and cannot reconstruct an image. Scan-accuracy views
show each person only their own scans. Users listed in
`SCAN_STATS_OPERATOR_USER_IDS` additionally see cross-user counts. That view
never shows album titles, images, hashes, or per-user rows, and the
allowlist check in application code is its only gate: the scan role's RLS
policy permits whole-table reads.

## Baseline controls

- Keep all provider and storage credentials on trusted server/worker processes.
- Use short-lived, single-object signed URLs; authorize before every creation/read.
- Generate object keys server-side and scope them by user and scan.
- Validate size, MIME declaration, decoded file signature, dimensions, and animation before processing.
- Strip EXIF from derived images. Define whether originals retain EXIF and communicate that policy.
- Encrypt traffic and managed storage; back up PostgreSQL and test restoration
  according to `docs/OPERATIONS.md`.
- Apply CSRF protection/session hardening, rate limits, upload quotas, and
  per-user job concurrency. Per-user daily-analysis, active-scan, and rolling
  spend controls are enforced before provider jobs enter the outbox.
- Hash stable user identifiers before using any provider safety identifier.
- Redact credentials, signed query strings, and user content from logs and error trackers.
- Set provider spend/rate limits and alert on unusual scan volume. The
  application limits are defense in depth, not a substitute for provider caps.

## AI-specific threats

- Prompt injection: text printed on a cover is untrusted data. The prompt explicitly says not to follow it.
- Hallucinated metadata: strict schemas ensure shape, not truth. Require evidence, use review policy, and validate against a catalog when edition precision matters.
- Denial of wallet: enforce file, batch, user, and concurrency limits before enqueueing provider work.
- Data leakage: do not place one user's images/results in another user's prompt, cache key, URL, or log context.

## Retention and deletion

Account data (scans, images, attempts, confirmations, library items/copies)
is retained until the user deletes their account; there is no automatic
time-based expiry in this slice (ADR-0014) — VinylHound is a personal
collection record, not an ephemeral service, so indefinite retention while
an account exists is the expected behavior. `DELETE /account` (ADR-0014,
mechanism updated by ADR-0029) performs an ordered hard delete of every
user-owned database row and best-effort deletes the corresponding S3 objects
(original, analysis, thumbnail, and linked crop when present); it defers the hard delete briefly if a scan
confirmation is still mid-flight (ADR-0029), but every user-owned row is
still deleted once that settles, with no user action required. Shared
catalog rows (`albums`, `releases`) are never deleted, since other users'
library items may reference them. A future backup/lifecycle policy
should also cover backups and any orphaned S3 objects a failed best-effort
delete leaves behind (see [cleanup operations](operations/monitoring.md#abandoned-uploads)). `store: false` is set
for OpenAI responses, but provider account data controls must also be
reviewed.

## Before multi-user/public deployment

Review the threat model, cross-user authorization coverage, dependency/container
scan results, secret scanning, abuse controls, and incident response before
release. Account export/deletion and the `/privacy` notice are implemented;
verify them against the release behavior. Implementation does not close the
manual security/operational drills tracked in [the roadmap](ROADMAP.md).

## GitHub security automation

`.github/workflows/security.yml` runs on pull requests, pushes to `main`, a
weekly schedule, and manual dispatch. It provides three visible Actions/PR
checks:

- **Security / CodeQL** scans JavaScript/TypeScript and uploads findings to
  the repository Security tab's code-scanning view.
- **Security / Secret scan** runs Gitleaks against complete committed history,
  redacts findings, uploads SARIF to the same Security view, and fails the
  check when it finds a secret. SARIF publishing is skipped only for untrusted
  fork pull requests, where GitHub withholds `security-events: write`.
- **Security / Dependency review** fails a pull request that introduces a
  high-or-higher severity dependency or an AGPL-licensed dependency.

Enable **Code scanning alerts**, **Secret scanning alerts**, **Dependabot
alerts**, and **Dependabot security updates** in the repository's GitHub
Security settings. CodeQL/Gitleaks findings then appear in the Security tab;
Dependabot advisories appear there independently of workflow runs. The
[repository settings script](../scripts/configure-github-repository.sh)
requires the job names emitted by GitHub Actions on `main`: `validate`,
`CodeQL`, `Secret scan`, `Dependency review`, `Terraform validate`, and all four
`Container build and scan (...)` jobs. GitHub's UI groups these jobs under
workflow names, while branch protection matches their unprefixed check names.
The rules bind those checks to the GitHub Actions app and require an up-to-date
base.
`dependabot.yml` checks npm dependencies weekly. The
[`Merge verified Dependabot updates` workflow](../.github/workflows/dependabot-merge.yml)
uses the existing PR checks and `main` branch protection to squash merge
same-repository Dependabot PRs that only change npm manifests or the root
lockfile. It requires CI validation and the discovery image scan to pass, with
no failing or pending reported checks. GitHub deletes the source branch after
the merge through the repository's **Automatically delete head branches** setting.

The job runs after qualifying PR checks finish, hourly as a fallback, and on
manual dispatch from `main`. A red worker-Lambda image scan blocks the merge
until it passes. Draft PRs and updates with conflicts or an outdated base wait
for review or a Dependabot rebase. The merge job works from GitHub metadata
with its repository token. The separate PR workflows build and test the changes.
GitHub suppresses push-triggered workflows for merges using this token. To
publish development images for an automated merge, run **Build development
images** from `main` through Actions.

## Public repository and supply chain

Root `SECURITY.md` is the contributor-facing disclosure policy; vulnerabilities
go through GitHub private vulnerability reporting, never public issues.
`CONTRIBUTING.md`, issue forms, the pull-request template, CODEOWNERS, and
`docs/PUBLIC_REPOSITORY.md` define the issue-first workflow and visibility gate.

GitHub workflow permissions are read-only by default. Third-party actions are
pinned to commit SHAs. Pull-request workflows never use `pull_request_target`,
AWS OIDC, deployment environments, OpenAI/Clerk keys, or AWS runtime secrets.
Only an exact repository/environment OIDC subject can assume a deploy role.

The private pre-release repository still runs the full-history Gitleaks check,
but does not attempt to upload Gitleaks SARIF or CodeQL results until the
visibility-change gate has completed and GitHub code scanning is enabled. This
keeps security scanning enforced without failing solely because private-repo
code-scanning uploads are unavailable.

Container builds use digest-pinned bases, run as a non-root user with a
read-only root filesystem, produce standalone CI SBOMs, and are scanned before
deployment. Development deployment images omit attached SBOM/provenance
attestations because Lambda requires a single supported image manifest.
Development Lambda roles, staging ECS task roles, and
production EKS Pod Identity roles separate web from worker access; only worker
runtimes receive the OpenAI key. S3 and SQS are private and encrypted, S3 is
versioned, and AWS access uses short-lived role credentials.
