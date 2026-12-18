# Documentation checks

Run `npm run check:docs` from the repository root. It runs checker regression
tests and checks tracked/unignored Markdown files, including new local files.
It uses the pinned Prettier Markdown parser and needs no network services.

Checks include local file targets, Markdown heading fragments (including repeated
headings and Unicode text), reference-style links, images, explicit HTML IDs,
and the handoff's independent 200-line / 12,000-byte limits. Fenced code examples
are not interpreted as links. External URL availability and Mermaid rendering
are outside its scope; it cannot prove prose matches implementation.

Historical outgoing links under `docs/history/` and `docs/handoff/archive/`
(except their README indexes) are excluded. Dated review files marked
`**Type: historical evidence.` are also excluded. Their original context is
preserved; incoming links from current documents must still resolve. Do not
mark current guidance historical merely to bypass a broken link.

The check runs in `npm run check` and as an independent CI step. Add regression
coverage when changing parser/anchor behavior. No dependencies or lockfile
updates are required.
