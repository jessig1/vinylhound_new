# Claude guide for VinylHound

Claude is the secondary agent in this repository. OpenAI Codex is the primary
implementation agent; Claude continues work when Codex is unavailable and
provides independent review. Both agents follow [AGENTS.md](AGENTS.md) — the
shared engineering guide — and keep [docs/HANDOFF.md](docs/HANDOFF.md) current.

## Session start

1. Read `docs/HANDOFF.md` for the current state and the resume point.
2. Read `AGENTS.md` for boundaries, product rules, and change expectations.
3. Consult `docs/ROADMAP.md` before choosing any work beyond the resume point.

## Roles

**Continuation.** When asked to resume or continue: pick up the resume point in
`docs/HANDOFF.md` exactly as written; do not restart or re-plan completed work.
Follow the same conventions the previous sessions used — contracts before
implementations, tests at boundaries, docs synchronized with behavior, an ADR
for any decision that is expensive to reverse.

**Outside evaluation.** When asked to review or evaluate: do not modify code
unless asked. Deliver findings ordered by severity — errors (broken behavior,
contract/doc drift, invariant violations), then gaps (missing tests, unhandled
cases, roadmap risks), then suggestions. Cite file and line. Verify claims
against the code rather than the docs alone, and call out anywhere docs and
code disagree. State clearly which areas were not examined.

## Handoff discipline

Complete the shared task-delivery procedure in
[docs/AGENT_DELIVERY.md](docs/AGENT_DELIVERY.md): track outstanding manual work,
commit and push each task with its `p-<phase>.<milestone>.<task>` subject, monitor
the pushed commit's Actions runs, and create/update issues for failures.

Follow the shared handoff discipline in [AGENTS.md](AGENTS.md#multi-agent-handoff).
Read the compact current snapshot at startup; consult archives only for relevant
history. Replace stale snapshot content and append the session entry to the
monthly archive, keeping the snapshot within 200 lines and 12 KB.

## Commands and environment

Commands are listed in `AGENTS.md`. Notes for this machine (Windows 11; the
user's shell is WSL2 Ubuntu, but this checkout stays at
`C:\Users\essig\Desktop\vinylhound` on the Windows drive):

- Run `npm`/`node`/`npx` as usual from the WSL shell — `~/.bashrc` wraps them
  to invoke the Windows-native binaries (via WSL interop) whenever the cwd is
  inside this repo, forwarding to plain WSL node/npm everywhere else. This
  works around a real WSL2 DrvFs bug: running WSL's own Linux npm against a
  `/mnt/c/...` path throws spurious `ENOTDIR`/`ENOENT` errors from concurrent
  `mkdir` calls during install on a monorepo this size. Don't remove or
  "simplify" that wrapper — it's the fix, not a workaround to clean up.
- Use `cp .env.example .env` (a WSL shell, even though npm/node route to
  Windows binaries for this repo).
- `npm run check` and `npm run build` are infrastructure-free.
  `npm run test:integration` requires `docker compose up -d` first.
- Leave `OPENAI_API_KEY` empty for tests and CI; a non-empty key makes the
  worker billable.
