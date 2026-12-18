# Development troubleshooting

**Type: guide.** Inspect the current shell, checkout, and service output first.
Machine-specific observations below are conditional, not universal setup rules.

| Symptom                                           | Check and next action                                                                                                                                                         | Expected result                                                    |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Camera or hashing unavailable                     | Use localhost on the development computer or HTTPS on another device; see [camera setup](local-development.md#camera-and-https).                                              | Browser reports a secure context and grants camera access.         |
| HTTPS reports a protocol error                    | Stop the HTTP listener; run `npm run dev:https` and check the printed URL. If Next falls back to HTTP, inspect certificate-generation output.                                 | A confirmed HTTPS listener, with a trusted certificate.            |
| HMR fails on a local IP                           | Restart web after network adapter/IP changes; allowed development origins are computed at startup.                                                                            | WebSocket connects for the workstation's exact local IPv4 address. |
| Jobs remain queued locally                        | Check Redis, worker output, and whether the worker has a configured OpenAI key. The real worker refuses startup with an empty key. Synthetic tests use a separate entrypoint. | Worker consumes the same configured queue as web publishes to.     |
| New upload fails after pulling                    | Run pending database migrations against the intended local database.                                                                                                          | Migration ledger and scan/core schema match the checkout.          |
| Integration tests intermittently lose outbox rows | Stop the development worker or use a separately migrated scratch database with matching scan/core role URLs.                                                                  | Tests exclusively own their database/queues.                       |

## Windows and WSL

Use one consistent Node/npm toolchain for a checkout. On the maintainer's Windows
machine, a WSL shell profile has wrapped Node/npm/npx to invoke Windows binaries
for this Windows-drive checkout, following concurrent `mkdir` failures
(`ENOTDIR`/`ENOENT`) under WSL DrvFs. Check `type node npm npx` in WSL before
changing that wrapper; preserve it when present. Native PowerShell sessions can
use their configured Windows binaries directly. Do not assume a fixed checkout
path or that every machine has these shell functions.

Run Windows integration tests from the actual checkout using an uppercase
`C:\` drive path if module resolution differs by drive-letter casing. See
[testing notes](../TESTING.md#scan-outcome-signals-adr-0035).

## Cloud scans fail immediately

Use [operations monitoring](../operations/monitoring.md) and correlate the scan
and attempt IDs. A very short failed provider call can indicate rejected
credentials or model configuration; the current normalized `unknown` category
does not establish a specific cause. Never log keys, signed URLs, or image bytes.

The 2026-12-17 incident was resolved by rotating the OpenAI secret and redeploying
the same image digests from `vinylhound-platform` to re-inject the runtime
environment. Rotation alone did not refresh the running Lambda. Verify the
platform workflow and exact revision; the application repository's old deploy
workflow is frozen. This is an incident example, not a reason to rotate a key
without diagnosis.
