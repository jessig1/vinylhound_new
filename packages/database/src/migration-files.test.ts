import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const directory = fileURLToPath(new URL("../migrations/", import.meta.url));

// node-pg-migrate's own section markers (see its sqlMigration getActions).
const MARKERS = {
  up: /^\s*--[\s-]*up\s+migration/im,
  down: /^\s*--[\s-]*down\s+migration/im,
};
const marker = (direction: "up" | "down") => MARKERS[direction];

describe("SQL migration files", () => {
  // Without an up marker, node-pg-migrate 9.0.1 treats the whole file as the
  // up step, so a file's own down section runs immediately and silently
  // undoes it (this happened to 024 on fresh databases; repaired in 025).
  it("mark their up section before any down section", () => {
    const unsafe = readdirSync(directory)
      .filter((file) => file.endsWith(".sql"))
      .filter((file) => {
        const content = readFileSync(`${directory}${file}`, "utf8");
        const down = content.search(marker("down"));
        if (down < 0) return false;
        const up = content.search(marker("up"));
        return up < 0 || up > down;
      });
    expect(unsafe).toEqual([]);
  });
});
