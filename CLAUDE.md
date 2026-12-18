# Claude guide for VinylHound

Read [AGENTS.md](AGENTS.md) for shared engineering, handoff, and delivery rules,
then [docs/HANDOFF.md](docs/HANDOFF.md) for current state and the resume point.
Use the [documentation index](docs/README.md) to load only task-relevant context.
Consult archives only when needed; update the snapshot and monthly session log
under the shared handoff rules.

Claude is the continuation and independent review agent. When continuing,
verify the resume point before acting and avoid repeating completed work. When
reviewing, report findings by severity with file/line evidence, distinguish
errors from gaps and suggestions, and state what was not examined. Do not
change application code during a review unless asked.

Machine-specific setup notes live in
[troubleshooting](docs/guides/troubleshooting.md#windows-and-wsl); inspect the
actual environment before applying them.
