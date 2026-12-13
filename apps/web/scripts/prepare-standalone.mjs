import { cp, mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

// Next's standalone output intentionally excludes public static assets. The
// production container copies them separately; mirror that assembly here so
// the isolated Playwright server hydrates client components.
const distDir = process.env.NEXT_DIST_DIR ?? ".next";
const source = join(distDir, "static");
const destination = join(
  distDir,
  "standalone",
  "apps",
  "web",
  distDir,
  "static",
);

await stat(source);
await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true, force: true });

// Next's file tracing copies sharp's native addon but not the libvips DLLs it
// loads beside it on Windows (Linux/macOS libvips is a separately traced
// package). Without them upload completion cannot normalize images in a local
// Windows e2e run. Copy any missing sibling files; existing ones are kept.
const repoImg = join("..", "..", "node_modules", "@img");
const tracedImg = join(distDir, "standalone", "node_modules", "@img");
for (const entry of await readdir(tracedImg).catch(() => [])) {
  if (!entry.startsWith("sharp-")) continue;
  const from = join(repoImg, entry, "lib");
  for (const file of await readdir(from).catch(() => [])) {
    await cp(join(from, file), join(tracedImg, entry, "lib", file), {
      force: false,
    });
  }
}
