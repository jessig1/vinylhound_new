import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkDocuments, handoffErrors, inspectMarkdown } from "./check.mjs";

test("Markdown syntax, duplicate anchors, references, and code fences", async () => {
  const { anchors, links } = await inspectMarkdown(
    '# Café **review** / `API`\n\n## Again\n\n## Again\n\n<a id="custom"></a>\n\n[x][ref]\n\n[ref]: #again-1\n\n![image](image.png)\n\n```md\n[example](absent.md)\n```\n',
  );
  assert(anchors.has("café-review--api"));
  assert(anchors.has("again-1"));
  assert(anchors.has("custom"));
  assert.deepEqual(links, ["#again-1", "image.png"]);
});

test("missing files/anchors fail; history skips outgoing links but validates incoming anchors", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "vinylhound-docs-"));
  try {
    mkdirSync(path.join(root, "docs/history"), { recursive: true });
    writeFileSync(
      path.join(root, "README.md"),
      "# Current guide\n\nThe marker `**Type: historical evidence.` is documented here.\n\n[ok](docs/history/old.md#evidence)\n\n[bad](missing.md)\n\n[bad](docs/history/old.md#absent)\n",
    );
    writeFileSync(
      path.join(root, "docs/history/old.md"),
      "# Evidence\n\n[old](missing.md)\n",
    );
    const errors = await checkDocuments(root, [
      "README.md",
      "docs/history/old.md",
    ]);
    assert.equal(errors.length, 2);
    assert(errors.some((error) => error.includes("missing target missing.md")));
    assert(
      errors.some((error) =>
        error.includes("missing heading docs/history/old.md#absent"),
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("handoff enforces both independent limits", () => {
  assert.deepEqual(handoffErrors("line\n".repeat(200)), []);
  assert.equal(handoffErrors("line\n".repeat(201)).length, 1);
  assert.equal(handoffErrors("line\n" + "\n".repeat(200)).length, 1);
  assert.equal(handoffErrors("a".repeat(12_001)).length, 1);
});
