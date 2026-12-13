# Testing and AI evaluations

## Test layers

- Unit: pure domain policy, normalization, state transitions, schema validation.
- Contract: frozen wire fixtures under `packages/contracts/fixtures/` (ADR-0022).
  `npm test` proves the current schemas accept every fixture a deployed
  version sent; `npm run check:contracts` extracts the previous commit's
  contracts from git and proves they accept this tree's event payloads, and
  that no fixture was edited in place. The latter needs git and runs as its
  own CI step.
- Integration: PostgreSQL transactions/outbox, object-storage signing, queue redelivery, OpenAI adapter with recorded/synthetic responses.
- End to end: WCAG 2 A/AA accessibility checks plus mobile and desktop browser
  flows for camera/file inputs, upload progress, refresh recovery, review, and
  library changes.
- AI evaluations: live provider runs against a private labeled image set; not part of every CI run.

CI should never require production secrets or make billable OpenAI calls. Provider integration tests are opt-in and use a dedicated low-budget project.

## Experimental cover capture (P5.1 Task 1)

For P5.1-D01's opt-in development diagnostics, private raw-frame exports,
recording bounds, and synthetic replay/overhead checks, see the
[local diagnostic guide](CAPTURE_DIAGNOSTICS_D01.md). D02's
[private labeling and production replay tools](CAPTURE_BASELINE_D02.md) are
available through `npm run capture:d02`; its real-camera corpus and accuracy
baseline remain pending. `node --import tsx scripts/capture/verify-d02.ts`
checks the generated browser recording, offline annotation, CLI, and replay
alignment without backend services or provider calls.

`CAPTURE_CANDIDATE_MODE_ENABLED=false` is the default; live camera capture
uses a manual shutter. Since ADR-0034, the shutter is the dependable path in
every mode:

- It sits on the viewfinder, and Space triggers it unless focus is on a
  control.
- Each press keeps the sharpest of a four-frame burst and uploads the full
  frame.
- The guide is square.
- Every camera capture gets a flash, a thumbnail, a status announcement, and
  a five-second Undo. During that window the record uploads but is not
  submitted, so no analysis is queued. Finish scanning ends every open window. For local candidate-mode trials, set it to `true` in
  the root `.env` and restart the web process. Do not enable public automatic
  capture until P5.2/P5.3's private detector/device and AI gates pass.
  Use the [P5.1 per-device gate sheet](CAPTURE_GATE_EVALUATION.md) to record
  physical camera results with counts and denominators. The first private webcam
  trial failed exploratory recall/crop checks; iPhone and Android have no scored
  results yet.

The layered detector combines luminance and color edges, strong and
scene-adapted edge passes, four-side support, size/position/perspective checks,
crop detail, and temporal stability. A larger incomplete sleeve boundary blocks
a nested artwork crop. Geometry still cannot prove an object is an album.

Since ADR-0034, candidate mode outlines only a candidate that passed every
check, and it shows hold-steady progress only while qualifying. Tentative
amber outlines, the **Cover edges/Framing/Image detail** list, and geometric
advice are no longer shown: the
[replay](CAPTURE_REPLAY_RCA_2026-12-12.md) found they described wall objects
and hand/background blobs. Use the D01 diagnostics panel to inspect
rejections during development.

Synthetic regression scenes cover weak-contrast and similar-luminance color
boundaries, small and clipped sleeves, nested artwork, dark/light artwork,
detail loss, noisy/gradient backgrounds, and multiple targets. The live-camera
browser journey checks that a small cover and a clipped cover get no outline,
no geometric advice, and no capture, and that a weak-contrast target is still
captured automatically. These are implementation checks; replay the
original private webcam clip and collect physical phone trials before claiming
that the reported real-camera misses are fixed.

Unit tests under `apps/web/src/app/scan/camera/` exercise synthetic negative
scenes, normalized corners, time-based tracking, best-frame selection,
duplicates, and replacement. Browser tests use actual synthetic canvas images
and the bundled worker; they submit through the existing signed-upload path
with the non-billable e2e worker. Run the focused camera journey with:

```bash
npm run test:e2e --workspace @vinylhound/web -- live-camera.e2e.ts
```

The e2e environment explicitly enables candidate mode. Tests cover:

- no-cover intervals, held covers, and replacement/reintroduction;
- manual fallback and stale encoding after pause;
- with the worker unavailable: Space capture, Undo before submission (nothing
  is submitted after the window), and Finish scanning during an open undo
  window.

Undo windows add about five seconds before each camera record submits, so
journeys poll submission counts rather than waiting for fixed delays.
`frame-sharpness.test.ts`, `capture-shortcuts.test.ts`, and the burst cases in
`cover-camera.test.ts` cover sharpest-frame selection, snapshot release, and
shortcut guards. Passing these tests is not a real-camera accuracy claim.
P5.1 Task 3 uploads the accepted full camera frame and the exact local crop
preview as private linked objects. Completion validates both before deriving
the analysis and thumbnail images from the crop. Manual and file uploads still
derive both from their full source. Device recall and crop quality remain
P5.2 gates; a structurally valid crop can still show the wrong artwork.
P5.1 Task 2 browser checks also cover a 20-record local bound, an authoritative
quota pause, retry with stable scan identity, one shared batch rollover under
concurrent full-batch responses, cancel during an in-flight request, resuming
submission after refresh without reattaching completed bytes, and preserving
completed batch links after refresh. The queue counts retained photo/preview
bytes and reserves the uncompressed source while encoding against a 32 MiB
local limit. Real phone/webcam memory and detector accuracy remain P5.2 work.

For local camera and upload trials, use `http://localhost:3000/scan` on the
development computer or HTTPS from another device. HTTP LAN/WSL addresses do
not expose camera or image hashing APIs. Browser UUID generation falls back
to `getRandomValues` when `randomUUID` is absent, allowing drafts and review
actions to render. The scan-flow upload/review regression disables native
UUIDs throughout the journey; a separate test checks clear guidance when
image hashing is unavailable.

`npm run dev` uses HTTP; localhost supports these browser APIs without TLS.
For explicit local HTTPS, stop that server and run `npm run dev:https` before
opening `https://localhost:3000/scan`. Next.js generates development
certificates on first use. On Windows, the command limits mkcert to the
operating system trust store because Java's protected certificate store can
otherwise cause Next.js to fall back to HTTP. Confirm that the server prints
an HTTPS URL.

## Scan outcome signals (ADR-0035)

Unit tests:

- `scan-outcome.test.ts` covers name normalization (case, punctuation,
  diacritics, "&", and a leading "the") and the five labels. A cosmetic edit
  still counts as a match; a substantive title change counts as corrected.
- `perceptual-hash.test.ts` covers hash stability across re-encoding and
  resizing, separation of different artwork, and bit distance.
- The contract tests cover the optional `captureMethod` upload field and the
  export image fields. The latter includes a regression check that an
  image's `cropProvenance` no longer makes the export fail.
- The config tests cover the operator allowlist and empty optional URLs.

`outcome-repository.integration.ts` builds attempts, candidates,
confirmations, and dispositions directly, then checks the derived labels, the
choice of identifying attempt, front-image capture signals, and the
cross-user read. It deletes its scans afterwards.

The scan-flow browser journey confirms an unedited top suggestion, checks
`/account/scan-accuracy` (including the operator section; the e2e environment
allowlists the development user), and asserts that the account export carries
`file_upload` and a hash for the scan's image. The page is also in the axe
audit.

`migration-files.test.ts` fails when a SQL migration has a down section but no
earlier `-- Up Migration` marker. node-pg-migrate 9.0.1 runs such a file
entirely as "up", which silently undoes it; this happened to 024 on fresh
databases and is repaired by 025.

Database integration tests share the database named in `.env` with any running
`npm run dev:worker`. That worker claims outbox rows every second, so
outbox- and receipt-dispatch tests become flaky while it runs. Stop the
worker, or point `DATABASE_URL`/`SCAN_DATABASE_URL`/`CORE_DATABASE_URL` at a
freshly migrated scratch database. Run Vitest from an uppercase `C:\`
working directory on this Windows checkout.

## Evaluation dataset

Store consented images outside the public repository with a versioned manifest containing:

- case ID and allowed use/retention;
- expected artist/title and any verified edition facts;
- view types (front, back, spine, label, barcode, runout);
- quality tags (glare, crop, blur, handwriting, protective sleeve, low light);
- difficulty/ambiguity notes;
- expected outcome: identify, needs review, or unresolved.

Include common, obscure, reissue, compilation, similarly titled, text-free, damaged, and adversarial/instruction-bearing covers. Split development and holdout sets to avoid tuning directly to every example.

## Metrics and gates

- Rank-1 artist/title exact or normalized match.
- Top-3 recall.
- Precision/recall per edition field, emphasizing false-positive rate.
- Review-routing precision/recall and unresolved correctness.
- Schema success and transient/terminal error rates.
- p50/p95 latency, tokens, and estimated cost.

For local development, a manual smoke test on the same difficult image plus 5-10 known albums is sufficient to validate the initial Sol/prompt-v2 path. Before public rollout or later model, prompt, detail, preprocessing, latency, or cost optimization, record the formal baseline, candidate, dataset version, metric deltas, and accepted tradeoff.

## Current commands

```bash
npm run test
npm run typecheck
npm run lint
npm run check
npm run check:contracts -- --base origin/main
npm run build
npm run test:integration
npm run test:e2e
npm run test:e2e:matrix
npm run eval:scaffold -- --manifest <private-manifest-path> --image-root <private-image-dir>
npm run eval:ai -- --manifest <private-manifest-path> --dry-run
npm run container:build
terraform -chdir=infra/terraform/bootstrap validate
terraform -chdir=infra/terraform/development validate
terraform -chdir=infra/terraform/environment validate
terraform -chdir=infra/terraform/production validate
```

## Platform and public-repository gates

### CI reliability

The required `validate` job in CI aggregates the Linux `checks` job and the
Windows formatting job. It fails if either dependency fails, is skipped, or
is cancelled. On Linux, formatting, lint, typechecking, tests, contract
compatibility, and builds continue independently after a successful `npm ci`
so a formatting error cannot hide a second failure. A failed install stops
those dependent checks; no check uses `continue-on-error`.

`.gitattributes` sets LF for detected text files without transforming binary
assets. Prettier explicitly requires LF, matching EditorConfig. Windows CI
sets `core.autocrlf=true` before checkout to exercise this policy rather than
relying on the runner's default. Existing checkouts may need a one-time
`npm run format`; do not validate with `--end-of-line auto`, which tests a
different policy from CI.

The Linux job also validates all workflow syntax, expressions, and reusable
workflow calls with a digest-pinned actionlint image. It disables actionlint's
optional ShellCheck integration; this is a workflow-wiring gate, not a shell
lint gate. To reproduce it locally with Docker, from the repository root:

```bash
docker run --rm -v "${PWD}:/repo" -w /repo rhysd/actionlint@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 -shellcheck= -color
```

Affected test/build selection falls back to the full command if its base
cannot be fetched. Contract compatibility remains strict when an explicit
base is supplied: inability to fetch that base fails the check. Initial pushes
and manual development deployments without a previous-event SHA run full
tests/builds and report the missing compatibility baseline explicitly.

`ci.yml` supports `workflow_call`. The **Build development images** workflow
uses it to validate the same commit on a push to `main` or on manual dispatch.
Validation has only `contents: read`. The image publishing job uses AWS OIDC
and can dispatch deployment to `vinylhound-platform`. The reusable call gives
the publisher a validation result for its own commit. The required PR check
is `validate` from the CI workflow. GitHub documents
the caller context and permission restrictions under
[reusable workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations).

Dependabot groups TypeScript and typescript-eslint updates. Automatic compiler
major updates are excluded because TypeScript 7's proposed update failed
`npm ci` against typescript-eslint 8.68.0's `>=4.8.4 <6.1.0` peer range in both
CI and container builds. Minor/patch compiler updates and lint-tool updates
remain enabled. A compiler major is a coordinated migration: check the proposed
tooling's published peer ranges, update the compiler and lint stack together,
regenerate the lockfile with normal npm peer resolution, and run `npm ci`,
`npm run check`, `npm run build`, and `npm run container:build` before changing
the ignore rule. Do not use `--force` or `--legacy-peer-deps` to make CI green.
See GitHub's [Dependabot options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
for group and ignore semantics.

### Infrastructure and security

Pull requests build and scan the web, long-running worker, Lambda worker, and
discovery images without publishing them. The Platform workflow creates an SBOM
for each image that passes its scan and rejects high or critical findings with
available fixes. Infrastructure changes also trigger validation of all four
Terraform roots and Kubernetes manifest checks with digest-pinned kubeconform.
Images must build without application secrets, run as a non-root user, and
support ARM64. Terraform formatting and validation use no secrets. AWS plans and
deployments use repository-scoped GitHub OIDC roles.

The Lambda worker's runtime base is pinned in `Dockerfile.worker-lambda`. For a
base-image finding, inspect the current AWS Node.js tag, confirm the candidate
digest contains AMD64 and ARM64 manifests, and rebuild and scan the worker image
with the same severity and fix filters as Platform CI before updating the pin.
If the Lambda base lags Amazon Linux security releases, update the pinned
`AL2023_RELEASE` to a repository snapshot with the fixes. Build and scan the
result before merging. AWS describes the release pin in its
[Amazon Linux update guide](https://docs.aws.amazon.com/linux/al2023/ug/deterministic-upgrades.html).
See [the security guide](SECURITY.md#github-security-automation) for how the
Dependabot merge job uses the Platform results.

Before making the repository public, run Gitleaks against the complete Git
history and manually inspect historical filenames for environment files,
exports, logs, signed URLs, private evaluation artifacts, and user images.
Fork pull requests must pass the ordinary CI and security jobs but cannot
receive repository secrets, GitHub environment secrets, or an AWS role. The
Phase 2 rehearsal records a fork-based run as evidence of this boundary.

Development validation must prove Lambda cold start, EventBridge outbox
publication, SQS partial-batch failure handling, and secret-free Terraform
state. Staging lifecycle validation must prove activation, a forward-only
migration, smoke checks, image promotion, and cleanup. Production rehearsal
additionally proves bounded TTL cleanup, safe SQS drain/reconciliation,
rollback, EKS Pod Identity and HPA behavior, CloudFront/WAF ingress, Aurora cold
resume/restore, and persistence across deactivate/reactivate.

The private live-model harness is documented in `docs/EVALUATION.md`. It validates
consent and maintainer-verified labels before any request, compares configurable
models on identical cases, checkpoints private per-attempt results, and reports
the metrics in this document. Live execution is opt-in and requires
`--confirm-live`; it is never part of CI.

`npm run test:integration` requires the local Compose services. It applies pending
database migrations and exercises PostgreSQL constraints plus a real signed upload
against local MinIO. It also exercises BullMQ against local Redis, including
deterministic-job deduplication and a real consumer. The worker integration suite
uses a synthetic in-process identifier to verify success, review routing,
transient retry, terminal failure, audit persistence, status projection, and
succeeded redelivery without making OpenAI calls. Unit and CI checks remain
secret-free and infrastructure-free.

Unit coverage for the cloud queue adapter verifies strict job parsing, FIFO
message-group/deduplication fields, and SQS source/dead-letter operational
counts. Live SQS, Lambda, ECS, and EKS behavior remains an account-level
rehearsal rather than a secret-bearing CI test.

Unit coverage in `packages/storage` verifies `normalizeImage` bounds a large
source image to the analysis/thumbnail dimension caps and re-encodes to JPEG,
and leaves an already-small image at its original size rather than enlarging
it (ADR-0007).

The database integration suite also verifies reviewed confirmation, idempotent
replay, release normalization, transactional wishlist-to-collection
conversion, batch grouping (idempotent batch creation, scans linked under one
batch, cross-batch isolation, transactional enforcement of the 20-scan server
limit), retrying a failed scan as a new attempt with
idempotent replay of a pending retry, canceling a queued scan so the
outbox dispatcher skips its job without publishing it, and aggregating
token/cost usage across a batch and across an account-wide window (ADR-0008):
a failed attempt with no recorded token usage is excluded from cost totals
but still counted by outcome, and estimated cost matches the per-model
pricing table in `packages/domain`. The worker integration
suite additionally verifies that a scan canceled after being queued is
skipped without a provider call. Database coverage also proves that a scan
completed before migration 009 falls back to its validated original object
when no normalized analysis copy exists.

Per-copy commands (ADR-0024) have their own database block, "per-copy
editing and last-copy rules": every copy field edits and reads back through
the record, a replayed edit converges, a copy addressed with another user's
id or through a different record of the same user is `not_found` with
nothing changed, removing the copy a confirmation recorded leaves the
confirmation's scan, release, reviewed snapshot and time intact with only
`copy_id` cleared while the scan still reads as confirmed, removing the last
copy keeps the record in the collection with zero copies until it is moved
(after which moving back records a first copy again), `createLibraryCopy`
returns the same copy for a replayed `Idempotency-Key` and `conflict` for
the same key with a different body or record, and a wishlist record or the
101st copy is rejected. The rule itself (`resolveCopyAddition`) is unit
tested in `packages/domain`.

`npm run test:e2e` is the fast mobile-Chromium gate. It runs Playwright against
a production build served from `.next-e2e` on port 3100; the harness copies the
build's static assets into the standalone output so client components hydrate,
fully isolated from a
running dev server: a dedicated `vinylhound_e2e` database (created and migrated
by the global setup), a dedicated queue name, and a synthetic worker
(`apps/worker/src/e2e-worker.ts`) that exercises the real outbox, queue,
storage, and persistence path without calling OpenAI. It covers grouping
labeled cover photos into independently trackable records, grouping two
front-cover photos into an independently trackable batch (the extracted
capture-session flow on `/scan`, the `/scans/batch/{batchId}` progress page,
and cross-navigation back from a batch item's review page), upload of a
misnamed cover file (content sniffing), identification review, refresh
recovery, confirmation into the collection, the collection listing, and
pre-upload rejection messaging for non-image and HEIC files.
`library-pagination.e2e.ts` seeds one record more than a page holds through
`POST /library` and proves the searched wishlist page shows one page then
appends the rest on "Show more", that the API pages by cursor with every
record once and in order, that an unreadable cursor is `400 invalid_cursor`,
and that the CSV export carries every match. `library-copies.e2e.ts` places
an owned record and walks the detail page: grading and placing the copy
(the draft settles on the trimmed value the server kept and survives a
reload), adding a second copy, removing it, removing the last copy through
the confirmation that says the record stays owned, the zero-copy state with
its axe check, the now-possible move to the wishlist with its settled
feedback, and the move back that records a copy again; a second test proves
`POST /library/{itemId}/copies` needs an `Idempotency-Key`, replays to the
same copy, refuses a changed body under the same key, and that a removed
copy is `404` on the next removal or edit. The suite also
runs axe-core WCAG 2 A/AA checks against dashboard, scan, collection, wishlist,
and account routes, and verifies a keyboard-visible focus target.

`npm run test:e2e:matrix` runs the same suite in four profiles: mobile Chromium
(Pixel 7), desktop Chromium, desktop Firefox, and mobile WebKit (iPhone 13).
It requires the Docker Compose services and a one-time
`npx playwright install chromium firefox webkit` (Linux/WSL also needs the
browser's OS shared libraries: `sudo npx playwright install-deps` once per
machine).

Two engine differences shape how specs are written, because Chromium alone
hides both:

- **Let a router refresh land before navigating.** A client component that
  calls `router.refresh()` after a mutation leaves an RSC fetch in flight;
  Firefox aborts a `page.goto`/`page.reload` issued during it
  (`NS_BINDING_ABORTED`). Wait for the component's settled signal (a button
  that re-enables through `useTransition`, as the copy editor and list
  actions do) or `page.waitForLoadState("networkidle")` first.
- **Prove React saw a fill.** Mobile WebKit hydrates after Playwright's first
  `fill` on a server-rendered input, and React then adopts the DOM value as
  its baseline, so the text is silently not state and re-filling the same
  text is not a change. `discover.e2e.ts`'s `search()` clears and refills
  until a React-rendered signal (the clear button) appears.

Computed styles also differ: Firefox reports `2.65px` for any `3px` outline,
so the focus-ring check asserts the WCAG 2.4.13 floor (≥ 2 CSS px) rather
than the stylesheet's literal value.

## Guided automatic capture: real-device protocol

The stubbed-camera Playwright checks prove the browser state machine: a held
frame creates one record, a material frame change rearms it, pausing releases
the track and explicit resume reacquires it, and a permission denial leaves file
upload usable. They do not prove camera autofocus, exposure, or browser media
behavior on a phone.

Before claiming P3.2's device outcome, run this protocol separately on an
iPhone using Safari and an Android phone using Chrome. Use a non-sensitive test
cover and record only sanitized device details and aggregate outcomes.

1. Record device model, OS version, browser version, test date, room/lighting,
   and whether the front cover is matte/glossy or sleeved. Do not record account
   identifiers, photos, signed URLs, or raw image data.
2. Start a new `/scan` session, choose **Use live camera**, and present the
   cover ten times. For each presentation: bring it into the guide, hold until a
   record appears, remove or substantially change the frame until it rearms,
   then present it again. Keep the normal target distance and lighting stable.
3. For each presentation, record capture or miss, elapsed time if notable,
   whether one record (and only one) was added, and any intervention (refocus,
   changed distance, glare adjustment, resume, or manual upload fallback).
4. Background the tab while armed and confirm the camera pauses; return,
   explicitly resume, and repeat one presentation. Deny camera permission once
   (or revoke it in browser settings), then confirm the upload control still
   works.
5. Save a sanitized result table in the private test record. The exit gate is at
   least 9 captures from 10 presentations on each target phone, with zero
   duplicate submissions. A miss is not silently discarded: note the condition
   and intervention used.

Suggested result columns: `device`, `os`, `browser`, `lighting`, `presentation
1..10 outcome`, `capture/miss count`, `duplicate count`, `pause/resume result`,
`fallback result`, and `interventions/notes`.
