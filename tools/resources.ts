import { existsSync, lstatSync, statfsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { directory } from "../apps/api/src/database/config.ts";

export const MiB = 1024n ** 2n;
// Additional MiB for new data, scratch (including WAL), and concurrent activity.
// See RESOURCE_STRATEGY for measured baselines. These estimates are not quotas.
const budgets = {
  "db-start": [16, 128, 256],
  "db-init": [96, 192, 256],
  "db-migrate": [64, 256, 256],
  "db-test": [128, 512, 512],
  "db-clean": [8, 128, 256],
  "db-build": [320, 512, 512],
  install: [384, 384, 512],
  build: [8, 64, 256],
  browser: [64, 128, 512],
  integration: [0, 32, 128],
  unit: [0, 8, 64],
  verify: [0, 0, 0],
  model: [0, 0, 512],
} as const;

export type Operation = keyof typeof budgets;
type Estimate = { databaseBytes?: bigint; archiveBytes?: bigint; expandedBytes?: bigint };
type Measurement = { bavail: bigint; bsize: bigint };
export class StorageError extends Error {}

export function hostedWorkspace(platform: string, env: NodeJS.ProcessEnv, root: string) {
  return (
    platform === "linux" &&
    env.NODE_ENV !== "production" &&
    env.GITHUB_ACTIONS === "true" &&
    env.RUNNER_ENVIRONMENT === "github-hosted" &&
    env.GITHUB_WORKSPACE === root
  );
}

export function budget(operation: Operation, hosted: boolean, sizes: Estimate = {}) {
  const [data, scratch, concurrent] = budgets[operation];
  let extra = BigInt(data + scratch) * MiB;
  if (operation === "model") {
    const { archiveBytes, expandedBytes } = sizes;
    if (!archiveBytes || !expandedBytes || archiveBytes < 0n || expandedBytes < 0n)
      throw new StorageError("model requires positive archive and expanded sizes");
    // Archive, staging and destination may coexist during replacement.
    extra += archiveBytes + 2n * expandedBytes;
  }
  if (operation === "db-migrate") {
    const bytes = sizes.databaseBytes;
    if (bytes === undefined || bytes <= 0n)
      throw new StorageError("db-migrate requires a measured database size");
    extra += 3n * bytes;
  }
  const margin = BigInt((hosted ? 2048 : 4096) + concurrent) * MiB;
  return { extra, margin, required: extra + margin };
}

export function available(
  directoryName: string,
  read: (path: string) => Measurement = (path) => statfsSync(path, { bigint: true }),
) {
  try {
    const { bavail, bsize } = read(directoryName);
    return typeof bavail === "bigint" && bavail >= 0n && typeof bsize === "bigint" && bsize > 0n
      ? bavail * bsize
      : null;
  } catch {
    return null;
  }
}

// A future directory shares its nearest existing parent's filesystem. Reject
// symlinks instead of following a checkout path into an unrelated location.
export function destination(path: string) {
  const root = process.cwd();
  const target = resolve(path);
  if (target === root) return root;
  if (!target.startsWith(root + sep)) throw new StorageError("Destination outside checkout");
  let found = root;
  for (const part of target.slice(root.length + 1).split(sep)) {
    const next = resolve(found, part);
    const stat = lstatSync(next, { throwIfNoEntry: false });
    if (!stat) break;
    if (!stat.isDirectory()) throw new StorageError("Unsafe output directory");
    found = next;
  }
  return found;
}

export function assess(
  operation: Operation,
  free: bigint | null,
  hosted: boolean,
  sizes: Estimate = {},
) {
  const { extra, margin, required } = budget(operation, hosted, sizes);
  const known = typeof free === "bigint" && free >= 0n;
  const shortfall = known ? (free < required ? required - free : 0n) : null;
  const message = `${operation} (bytes) available=${known ? free : "unknown"} additional=${extra} safety=${margin} shortfall=${shortfall ?? "unknown"}`;
  if (operation !== "verify" && shortfall !== 0n)
    throw new StorageError(
      `${message}. Check the target volume and retry when capacity is available.`,
    );
  return message;
}

export function checkSpace(
  operation: Operation,
  paths: string[],
  sizes: Estimate = {},
  probe = (path: string) => available(destination(path)),
) {
  if (!paths.length) throw new StorageError("A storage destination is required");
  let least: bigint | null = null;
  for (const path of paths) {
    let free: bigint | null;
    try {
      free = probe(path);
    } catch {
      free = null;
    }
    if (typeof free !== "bigint" || free < 0n) {
      least = null;
      break;
    }
    if (least === null || free < least) least = free;
  }
  return assess(
    operation,
    least,
    hostedWorkspace(process.platform, process.env, process.cwd()),
    sizes,
  );
}

export function dbSpace(
  operation: "db-start" | "db-init" | "db-migrate" | "db-test" | "db-clean",
  host: string,
  databaseBytes?: bigint,
  probe?: (path: string) => bigint | null,
) {
  return checkSpace(
    operation,
    [host, resolve(host, "data"), resolve(host, "data/pg_wal")],
    databaseBytes === undefined ? {} : { databaseBytes },
    probe,
  );
}

function main() {
  const [op = "build", a, b, ...rest] = process.argv.slice(2);
  if (op === "model" && !rest.length && a && b && /^\d{1,12}$/.test(a) && /^\d{1,12}$/.test(b)) {
    return checkSpace("model", [".cache/models"], {
      archiveBytes: BigInt(a) * MiB,
      expandedBytes: BigInt(b) * MiB,
    });
  }
  if (op === "db-up" && (a === "test" || a === "dev") && b === undefined) {
    const host = directory(a);
    return dbSpace(existsSync(host) ? "db-start" : "db-init", host);
  }
  if (a === undefined) {
    switch (op) {
      case "db-test":
        return dbSpace(op, directory("test"));
      case "db-build":
        return checkSpace(op, [".cache/postgres"]);
      case "install":
        return checkSpace(op, [".pnpm-store", "node_modules", ".cache"]);
      case "build":
        return checkSpace(op, ["apps/web/dist", "apps/api/dist", "packages/contracts/dist"]);
      case "browser":
        return checkSpace(op, [".cache"]);
      case "unit":
      case "verify":
      case "integration":
        return checkSpace(op, ["."]);
    }
  }
  throw new StorageError(
    "Choose verify, unit, integration, build, install, browser, db-build, db-up dev|test, db-test or model <archive MiB> <expanded MiB>",
  );
}

if (import.meta.main) {
  try {
    console.log(main());
  } catch (error) {
    console.error(
      error instanceof StorageError
        ? error.message
        : "Resource inspection failed. Check the local environment.",
    );
    process.exitCode = 1;
  }
}
