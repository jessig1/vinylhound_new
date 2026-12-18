import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parsers } from "prettier/plugins/markdown";

function walk(node, visit) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function plainText(node) {
  if (node.type === "html") return "";
  return (
    node.value ?? node.alt ?? (node.children ?? []).map(plainText).join("")
  );
}

function slug(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\-\s]/gu, "")
    .replace(/\s/g, "-");
}

// Use the already-pinned Markdown parser rather than interpreting links inside
// code fences as live documentation. No network access or new dependencies.
export async function inspectMarkdown(source) {
  const tree = await parsers.markdown.parse(source);
  const anchors = new Set();
  const links = [];
  const definitions = new Map();
  walk(tree, (node) => {
    if (node.type === "heading") {
      const base = slug(plainText(node));
      let anchor = base;
      let suffix = 0;
      while (anchors.has(anchor)) anchor = `${base}-${++suffix}`;
      anchors.add(anchor);
    }
    if (node.type === "html") {
      for (const match of node.value.matchAll(
        /\b(?:id|name)=["']([^"']+)["']/g,
      )) {
        anchors.add(match[1]);
      }
    }
    if (node.type === "definition") {
      definitions.set(node.identifier.toLowerCase(), node.url);
    }
  });
  walk(tree, (node) => {
    if (["link", "image"].includes(node.type)) links.push(node.url);
    if (["linkReference", "imageReference"].includes(node.type)) {
      const url = definitions.get(node.identifier.toLowerCase());
      if (url) links.push(url);
    }
  });
  return { anchors, links };
}

export function handoffErrors(source) {
  const lines = source.split(/\r?\n/).length - (source.endsWith("\n") ? 1 : 0);
  const bytes = Buffer.byteLength(source);
  const errors = [];
  if (lines > 200) errors.push(`handoff has ${lines} lines (maximum 200)`);
  if (bytes > 12_000) errors.push(`handoff has ${bytes} bytes (maximum 12000)`);
  return errors;
}

export async function checkDocuments(root, files) {
  const errors = [];
  const cache = new Map();
  const inspect = (file) => {
    if (!cache.has(file)) {
      cache.set(file, inspectMarkdown(readFileSync(file, "utf8")));
    }
    return cache.get(file);
  };
  for (const file of files) {
    const absolute = path.resolve(root, file);
    const source = readFileSync(absolute, "utf8");
    if (file.replaceAll("\\", "/") === "docs/HANDOFF.md") {
      errors.push(...handoffErrors(source).map((error) => `${file}: ${error}`));
    }
    // Historical text retains then-current relative links and headings. Still
    // parse it when a current document links TO one of its anchors.
    if (
      /^(?:docs\/handoff\/archive\/|docs\/history\/)/.test(
        file.replaceAll("\\", "/"),
      ) &&
      !file.endsWith("README.md")
    )
      continue;
    if (/^# [^\r\n]+\r?\n\s*\r?\n\*\*Type: historical evidence\./.test(source))
      continue;
    const { links } = await inspect(absolute);
    for (const url of links) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) continue;
      try {
        const [targetPart, fragment] = url.split("#");
        const targetPath = decodeURIComponent(targetPart.split("?")[0]);
        const target = targetPath
          ? path.resolve(
              targetPath.startsWith("/") ? root : path.dirname(absolute),
              targetPath.replace(/^\//, ""),
            )
          : absolute;
        if (!existsSync(target)) {
          errors.push(`${file}: missing target ${url}`);
        } else if (fragment && /\.md$/i.test(target)) {
          const { anchors } = await inspect(target);
          if (!anchors.has(decodeURIComponent(fragment))) {
            errors.push(`${file}: missing heading ${url}`);
          }
        }
      } catch (error) {
        errors.push(`${file}: cannot check ${url}: ${error.message}`);
      }
    }
  }
  return errors;
}

async function main() {
  const root = process.cwd();
  const files = execFileSync(
    "git",
    [
      "-c",
      `safe.directory=${root.replaceAll("\\", "/")}`,
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
    ],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter(
      (file) => /\.md$/i.test(file) && existsSync(path.resolve(root, file)),
    );
  const errors = await checkDocuments(root, [...new Set(files)]);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(
      `Documentation checks passed (${new Set(files).size} Markdown files; historical outgoing links excluded).`,
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  await main();
}
