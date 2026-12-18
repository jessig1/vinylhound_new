# VinylHound

[![CI](https://github.com/jessig1/vinylhound_new/actions/workflows/ci.yml/badge.svg)](https://github.com/jessig1/vinylhound_new/actions/workflows/ci.yml)
[![Security](https://github.com/jessig1/vinylhound_new/actions/workflows/security.yml/badge.svg)](https://github.com/jessig1/vinylhound_new/actions/workflows/security.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

VinylHound identifies vinyl albums from cover photos and helps you organize a
collection or wishlist. Capture or upload photos, review the suggested album,
correct it if needed, and save it. Collections support physical copies,
favorites, playlists, and catalog search.

AI and catalog results are reviewable candidates. A cover match does not prove
a particular pressing; edition details require additional evidence.

## Project status

Phase 4 service extraction is complete. Phase 5 focuses on capture reliability,
private AI evaluation, and collection-aware discovery. The manual shutter is the
default camera path; automatic capture remains experimental and default-off.
Manual release gates remain tracked in the [roadmap](docs/ROADMAP.md).

This is a portfolio and learning project with no uptime or support SLA. Demo
environments may be offline outside scheduled demonstrations.

## Quick start

Requires Node.js 22+, npm 10+, Docker, and Docker Compose. From the repository root:

```bash
npm install
```

Create your local configuration (PowerShell: `Copy-Item .env.example .env`;
macOS/Linux/WSL: `cp .env.example .env`), preserving any existing `.env`, then run:

```bash
docker compose up -d
npm run db:migrate
npm run dev
```

Open `http://localhost:3000`. The web shell needs no OpenAI key. For real
identification, configure a server-side key, then run `npm run dev:worker` in a
second terminal. Analysis incurs API charges; the real worker refuses to start
without a key. Tests use empty credentials and synthetic provider adapters.

See [local development](docs/guides/local-development.md) for configuration,
camera/HTTPS setup, expected results, and stopping services.

## Architecture

Local development runs Next.js web and a Node.js worker with PostgreSQL,
BullMQ/Redis, and MinIO. Cloud environments use SQS; staging and production
also run the standalone discovery service. Scan and core own separate PostgreSQL
schemas and roles in one database deployment. Confirmation completes through
an idempotent event pipeline.

Application source and image builds live here. Infrastructure and deployment
writes belong to [vinylhound-platform](https://github.com/jessig1/vinylhound-platform).
The local `infra/` copies are retained references. See the
[architecture summary](docs/ARCHITECTURE.md) and [diagrams](docs/architecture/README.md).

## Repository map

| Path                                    | Responsibility                                                        |
| --------------------------------------- | --------------------------------------------------------------------- |
| `apps/web`                              | Browser UX, HTTP API, and orchestration                               |
| `apps/worker`                           | Outbox publication, analysis, confirmation, and cleanup               |
| `apps/discovery`                        | MusicBrainz/Spotify service for staging and production                |
| `packages/contracts`, `packages/domain` | Shared schemas and business rules                                     |
| `packages/database`                     | Scan/core migrations, repositories, and connections                   |
| Other `packages/`                       | Provider ports, adapters, configuration, and service auth             |
| `docs/`                                 | Guides, reference, decisions, roadmap, and historical evidence        |
| `infra/`                                | Retained platform definitions; live ownership is in the platform repo |

## Documentation

Start with the [task-based documentation index](docs/README.md).

- **Develop:** [local setup](docs/guides/local-development.md),
  [testing](docs/TESTING.md), [contributing](CONTRIBUTING.md).
- **Understand:** [product](docs/PRODUCT.md), [architecture](docs/ARCHITECTURE.md),
  [API](docs/API.md), [decisions](docs/decisions/README.md).
- **Operate:** [operations](docs/OPERATIONS.md), [security and privacy](docs/SECURITY.md).
- **Continue as an agent:** [shared instructions](AGENTS.md), then
  [current handoff](docs/HANDOFF.md); consult history only when relevant.
- **Brief an AI agent:** [reusable prompts](docs/prompts/README.md) for fixes,
  features, planning, reviews, and delivery.

Run `npm run check` for documentation, formatting, lint, types, and tests;
`npm run build` builds all implemented workspaces.

## Contributing and support

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Use
[Discussions](https://github.com/jessig1/vinylhound_new/discussions) for proposals
and questions, and [Issues](https://github.com/jessig1/vinylhound_new/issues) for
accepted work and reproducible bugs. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Report vulnerabilities privately under [SECURITY.md](SECURITY.md).

## License

Available under the [MIT License](LICENSE).
