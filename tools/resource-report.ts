import { available } from "./resources.ts";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Only file metadata. Never traverse symbolic links, nested mounts or file contents.
function category(path: string) {
  if (path === ".git" || path.startsWith(".git/")) return "Git metadata";
  if (path.startsWith(".pnpm-store")) return "pnpm store";
  if (path.endsWith(".log")) return "Logs";
  if (path.startsWith(".local-data/dev")) return "Development cluster";
  if (path.startsWith(".local-data/test")) return "Test cluster";
  if (path.startsWith(".local-data/trial-")) return "Isolated trial clusters";
  if (path.startsWith(".local-data/")) return "Other local database data";
  if (path.startsWith(".cache/postgres/native")) return "PostgreSQL installation";
  if (path.startsWith(".cache/postgres/")) return "PostgreSQL sources and build";
  if (path.startsWith(".cache/runtime/") || path.startsWith(".cache/pm/"))
    return "Node and pnpm installation";
  if (path.startsWith(".cache/")) {
    if (/(^|\/)(profile[^/]*|isolated)(\/|$)/.test(path)) return "Browser profiles";
    if (path.endsWith(".png")) return "Screenshots";
    if (/\.(gz|tgz)$/.test(path)) return "Runtime archives";
    return "Other project caches";
  }
  if (path.split("/").includes("node_modules")) return "Dependencies";
  if (path.split("/").includes("dist")) return "Build output";
  return "Source, docs and other files";
}

export function report() {
  const root = lstatSync(".", { bigint: true });
  const seen = new Set<string>();
  const rows = new Map<string, { allocated: bigint; apparent: bigint }>();
  let skipped = 0,
    shared = 0;
  function visit(path: string) {
    const file = lstatSync(path, { bigint: true });
    if (file.dev !== root.dev) {
      skipped++;
      return;
    }
    if (file.nlink > 1n && !file.isDirectory()) {
      const id = `${file.dev}:${file.ino}`;
      if (seen.has(id)) {
        shared++;
        return;
      }
      seen.add(id);
    }
    const label = category(path);
    const row = rows.get(label) ?? { allocated: 0n, apparent: 0n };
    row.allocated += file.blocks * 512n;
    row.apparent += file.size;
    rows.set(label, row);
    if (file.isDirectory()) for (const name of readdirSync(path).sort()) visit(join(path, name));
  }
  visit(".");
  const total = { allocated: 0n, apparent: 0n };
  for (const item of rows.values()) {
    total.allocated += item.allocated;
    total.apparent += item.apparent;
  }
  rows.set("Total", total);
  console.log("KiB allocated / apparent (hard links counted once, clones may share blocks)");
  for (const [name, item] of rows) {
    console.log(name, Number(item.allocated) / 1024, Math.ceil(Number(item.apparent) / 1024));
  }
  console.log("Duplicate links", shared, "other mount points skipped", skipped);
}
try {
  console.log("Checkout available bytes", available(".")?.toString() ?? "unknown");
  report();
} catch {
  console.error(
    "Incomplete footprint. Check project directory permissions and retry with writers idle.",
  );
  process.exitCode = 1;
}
