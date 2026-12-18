# Local development

**Type: guide.** Run from the repository root. This configures a local
development identity and local services, not a public deployment.

## Prerequisites

- Node.js 22 or newer and npm 10 or newer.
- Docker and Docker Compose with the engine running.
- A copy of `.env.example` named `.env` (ignored by Git). Keep defaults for the
  first local run; never reuse the Compose credentials in shared environments.

## Start the application

1. Run `npm install`.
2. Copy configuration with `Copy-Item .env.example .env` in PowerShell, or
   `cp .env.example .env` in macOS/Linux/WSL. Preserve an existing `.env`.
3. Run `docker compose up -d`. `docker compose ps` should show PostgreSQL,
   Redis, and MinIO running; the MinIO initializer creates the image bucket.
4. Run `npm run db:migrate`. It applies pending migrations and establishes
   scan/core schema ownership; rerun after pulling migrations.
5. Run `npm run dev`, then open `http://localhost:3000`.
6. For real identification, configure the server-side `OPENAI_API_KEY` in
   `.env`, then run `npm run dev:worker` in another terminal. Skip the real
   worker when only exploring the web shell.

Expected result: the web app renders, you can select a photo at `/scan`, and
a configured worker publishes and consumes committed outbox records. Analysis needs a nonempty
`OPENAI_API_KEY` in the server/worker environment. The real worker refuses to start without it. Tests use
`apps/worker/src/e2e-worker.ts` with a synthetic identifier instead. Restart the
worker after configuring it. See
[provider configuration](../OPENAI_INTEGRATION.md) for model and image-detail
defaults; never put the key in browser code or logs.

The default identity is `DEVELOPMENT_USER_ID`, resolved server-side. Cloud auth
uses Clerk; it is not required for this local setup. Discovery adapters run
in process locally; `npm run dev:discovery` is only needed when deliberately
testing the remote-service configuration (ADR-0025).

## Camera and HTTPS

Use `http://localhost:3000/scan` on the development computer. Browsers treat
localhost as a secure context. Plain HTTP on a LAN/WSL IP lacks camera and
image hashing APIs; use HTTPS for another device.

To run local HTTPS, stop the HTTP server, then run:

```bash
npm run dev:https
```

Next.js generates a development certificate and may prompt to trust its CA.
Confirm that the server prints an HTTPS URL before opening
`https://localhost:3000/scan`. On Windows, the launcher selects the system
trust store to avoid Java certificate-store permission failures. Certificates
are ignored by Git. A phone must separately trust the certificate and use a
hostname/address covered by it; localhost on a phone refers to the phone.

The round shutter (or Space) captures the sharpest of a short burst. Undo is
available for five seconds before analysis starts. Experimental automatic
capture requires `CAPTURE_CANDIDATE_MODE_ENABLED=true` in `.env` and a web
server restart. Editing `.env.example` does not configure the running server.
Public rollout remains gated; see [capture tests](../TESTING.md#experimental-cover-capture-p51-task-1).

## Scan accuracy and operator view

Account → Scan accuracy groups suggestions by capture method and model.
User confirmations and explicit wrong-album marks supply outcome signals
([ADR-0035](../decisions/0035-scan-outcome-signals.md)). For the counts-only
cross-user operator view, add your internal user UUID to
`SCAN_STATS_OPERATOR_USER_IDS`; locally this is `DEVELOPMENT_USER_ID`.
Apply all pending migrations and restart web after configuration changes.

## Check and stop

Run `npm run check` for static/unit/documentation checks and `npm run build`
for workspace builds. [Testing](../TESTING.md) explains integration and browser
test prerequisites; use empty OpenAI credentials for tests.

Stop web and worker with Ctrl+C in their terminals. `docker compose stop`
stops local services while retaining the data volumes. See
[troubleshooting](troubleshooting.md) for startup and capture failures.
