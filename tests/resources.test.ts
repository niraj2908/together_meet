import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { clusterName } from "../apps/api/src/database/config.ts";
import {
  assess,
  available,
  budget,
  checkSpace,
  dbSpace,
  destination,
  hostedWorkspace,
  MiB,
  StorageError,
} from "../tools/resources.ts";

test("free-space gate accepts equality, reports exact shortfalls and rechecks after recovery", () => {
  const { required } = budget("db-start", false);
  assert.match(assess("db-start", required, false), /shortfall=0/);
  assert.throws(
    () => assess("db-start", required - 1n, false),
    /db-start .*available=\d+ additional=\d+ safety=\d+ shortfall=1\./,
  );
  assert.throws(() => assess("db-init", required, false), StorageError);
  assert.match(assess("db-start", required + 1n, false), /shortfall=0/);
  let free = 0n;
  const preflight = () => checkSpace("build", ["."], {}, () => free);
  assert.throws(preflight, StorageError);
  free = budget("build", false).required;
  assert.match(preflight(), /shortfall=0/);
});

test("capacity uses available blocks for the writer and fails closed without exposing paths", () => {
  assert.equal(
    available(".", () => ({ bavail: 4n, bsize: 1024n })),
    4096n,
  );
  assert.equal(
    available(".", () => ({ bavail: 0n, bsize: 4096n })),
    0n,
  );
  for (const measurement of [
    { bavail: -1n, bsize: 1n },
    { bavail: 1n, bsize: 0n },
    { bavail: 1n, bsize: -1n },
  ]) {
    assert.equal(
      available(".", () => measurement),
      null,
    );
  }
  const failed = () => {
    throw new Error("private location");
  };
  assert.equal(available(".", failed), null);
  assert.throws(
    () => checkSpace("install", ["."], {}, failed),
    (e) =>
      e instanceof StorageError &&
      !e.message.includes("private") &&
      e.message.includes("available=unknown") &&
      e.message.includes("shortfall=unknown"),
  );
  assert.match(checkSpace("verify", ["."], {}, failed), /available=unknown/);
  assert.throws(() => checkSpace("build", []), StorageError);
});

test("new folders use the existing parent and every database destination must fit", () => {
  assert.equal(destination("apps/web/not-created/subdir"), resolve("apps/web"));
  assert.throws(() => destination("../outside"), StorageError);
  assert.throws(() => destination("package.json/invalid"), StorageError);
  const seen: string[] = [];
  const host = resolve(".local-data/test");
  assert.throws(
    () =>
      dbSpace("db-test", host, undefined, (path) => {
        seen.push(path);
        return path.endsWith("pg_wal") ? 1n : 16000n * MiB;
      }),
    StorageError,
  );
  assert.deepEqual(seen, [host, resolve(host, "data"), resolve(host, "data/pg_wal")]);
});

test("migration reserves rewrite and WAL space, models require declared sizes", () => {
  const small = budget("db-migrate", false, { databaseBytes: 8n * MiB });
  const large = budget("db-migrate", false, { databaseBytes: 1500n * MiB });
  assert.ok(large.extra > small.extra + 3000n * MiB);
  assert.throws(() => budget("db-migrate", false), StorageError);
  assert.throws(() => budget("model", false), StorageError);
  assert.throws(
    () => budget("model", false, { archiveBytes: 0n, expandedBytes: 1n }),
    StorageError,
  );
  assert.equal(budget("model", false, { archiveBytes: 20n, expandedBytes: 50n }).extra, 120n);
  assert.ok(budget("unit", false).required < budget("db-test", false).required);
  assert.ok(budget("db-start", true).required >= 2048n * MiB);
  assert.ok(budget("db-build", true).required >= 3072n * MiB);
});

test("restricted contexts keep the local margin and cannot redirect development storage", () => {
  for (const platform of ["darwin", "linux"]) {
    assert.equal(hostedWorkspace(platform, {}, process.cwd()), false);
    assert.equal(
      hostedWorkspace(platform, { ...process.env, NODE_ENV: "production" }, process.cwd()),
      false,
    );
    assert.equal(hostedWorkspace(platform, process.env, resolve("different-workspace")), false);
  }
  const id = "0123456789abcdef";
  assert.equal(clusterName("test", id, "isolated"), `trial-${id}`);
  assert.equal(clusterName("dev", undefined, undefined), "dev");
  assert.equal(clusterName("test", undefined, "isolated"), "test");
  for (const value of ["", "..", "1".repeat(17), "a/b", "DEV"])
    assert.throws(() => clusterName("test", value, "isolated"), /invalid_test_instance/);
  assert.throws(() => clusterName("dev", id, "isolated"), /invalid_test_instance/);
  assert.throws(() => clusterName("test", id, undefined), /invalid_test_instance/);
});
