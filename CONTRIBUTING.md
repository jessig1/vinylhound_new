# Contributing to VinylHound

Thanks for helping improve VinylHound. This is an issue-first project: bug
fixes, documentation improvements, and small maintenance changes are welcome
as pull requests, while substantial features should be discussed before code
is written.

## Before you start

Open a GitHub Discussion or issue before changing service boundaries,
persistence, public contracts, identity, providers, infrastructure, or user
data handling. A maintainer will confirm scope and whether an architecture
decision record (ADR) is needed.

Security vulnerabilities must not be filed as public issues. Follow
[SECURITY.md](SECURITY.md) instead.

## Local development

Follow [local development](docs/guides/local-development.md) for prerequisites,
configuration, services, migrations, and expected results. Use the
[documentation index](docs/README.md) for task-specific reading.

Before opening a pull request, run `npm run check` on the final change. For
application changes, also run `npm run build`.

`npm run check` includes local documentation links/anchors and handoff limits.
External URLs and historical outgoing links are excluded; see
[checker scope](scripts/docs/README.md).

Run the applicable checks after the final documentation or handoff edit.
Use the configured Prettier line-ending policy. `.gitattributes`, EditorConfig,
and Prettier require LF text files on every platform, even when Windows Git
uses `core.autocrlf=true`. An existing
checkout can still contain old CRLF files: run `npm run format` once and review
the diff to normalize them; fresh checkouts use LF automatically.

CI checks formatting on Linux and Windows and reports independent validation
failures together. The required `validate` check from CI aggregates both jobs.
The development image workflow runs the same validation before obtaining AWS
credentials or publishing images. See [the CI maintenance notes](docs/TESTING.md#ci-reliability)
for workflow checks and dependency-upgrade policy.

Run `npm run check:contracts` for any change under `packages/contracts` — it
compares against `origin/main` locally and is a separate CI step (ADR-0022).
Run `npm run test:integration` for provider or persistence changes and the
relevant Playwright command for browser-facing changes. Integration and e2e
tests require the local Compose services.

## Engineering expectations

- Follow the dependency boundaries in [AGENTS.md](AGENTS.md) and
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- Update contracts before implementations when data crosses a process or
  network boundary.
- Add unit tests for domain rules and integration tests at provider boundaries.
- Keep database migrations forward-only and update the Drizzle schema in the
  same pull request.
- Add or amend an ADR when a change affects service boundaries, persistence,
  public contracts, identity, or providers.
- Keep documentation synchronized with behavior.
- Preserve idempotency and the image-to-result audit trail.
- Treat AI and catalog output as untrusted candidates.

## Branches, commits, and pull requests

- Branch from `main` and use a short descriptive name such as
  `fix/upload-timeout` or `docs/restore-runbook`.
- Keep a pull request focused on one issue.
- For numbered tasks, use the exact commit subject
  `p-<phase>.<milestone>.<task>` (for example `p-4.2.3`) and put the description
  and validation in the body. Preserve that subject when squash merging.
  Agents follow the full [task-delivery procedure](docs/AGENT_DELIVERY.md),
  including manual-task issues, pushing each task, and monitoring Actions.
- Use a conventional-style pull-request title, for example
  `feat: add queue age alarm` or `fix: preserve signed upload headers`.
- Link the issue or Discussion that established the scope.
- Describe tests, documentation changes, operational impact, and rollback.
- Add screenshots for visible UI changes.
- Expect squash merging; individual commit history does not need to be
  preserved.

## Sensitive and private material

Never commit:

- API keys, credentials, session tokens, or complete signed URLs;
- `.env` files, production logs, database exports, or user identifiers;
- raw production images or unconsented album photos;
- the private AI evaluation manifest, case images, or per-attempt results; or
- copied production data in tests or fixtures.

Use synthetic fixtures and redacted examples. If a secret may have entered Git
history, stop work and report it privately so it can be rotated.

## AI-assisted contributions

AI assistance does not change contributor responsibility. Review every change,
verify licenses and provenance, run the required tests, and describe material
AI assistance in the pull request. Do not send repository secrets, private
evaluation data, or user content to an unapproved model or service.

By contributing, you agree that your contribution is licensed under the
[MIT License](LICENSE).
