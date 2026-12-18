import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { host } from "../../apps/api/src/config.ts";
import { connection, type Status } from "../../apps/web/src/connection.ts";

function rejectedStartup(port: string) {
  const result = spawnSync(process.execPath, ["--conditions=source", "apps/api/src/main.ts"], {
    env: { ...process.env, API_PORT: port },
    timeout: 5000,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /"event":"startup_failed"/);
  assert.doesNotMatch(result.stderr, /sensitive|stack|\.ts:/);
  return result.stderr;
}

test("startup rejects invalid settings before binding", () => {
  rejectedStartup("sensitive");
});

test("development origin serves the client, rejects a second process and releases the port", {
  timeout: 20000,
}, async (t) => {
  const probe = createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  const address = probe.address();
  assert.ok(address && typeof address === "object");
  const port = String(address.port);
  const origin = `http://${host}:${port}`;
  await new Promise<void>((resolve) => probe.close(() => resolve()));

  const child = spawn(process.execPath, ["--conditions=source", "tools/dev.ts"], {
    env: { ...process.env, API_PORT: port, VITE_TEST_SECRET: "sensitive-fixture" },
    timeout: 15000,
  });
  const closed = once(child, "close");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  });
  const started = await Promise.race([once(child.stdout, "data"), closed]);
  assert.ok(String(started[0]).includes(origin), "dev failed to start");
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(String(page.headers.get("content-security-policy")), /connect-src 'self'/);
  const html = await page.text();
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script);
  const asset = await fetch(origin + script);
  assert.equal(asset.status, 200);
  assert.doesNotMatch(await asset.text(), /sensitive-fixture|@fastify|node:fs|\/@fs\//);
  for (const path of ["/.env", "/package.json", "/src/main.tsx"]) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  const states: Status[] = [];
  const client = connection(
    (s) => states.push(s),
    (path, options) => fetch(origin + path, options),
  );
  await client.refresh();
  assert.deepEqual(states, ["checking", "connected"]);
  assert.match(rejectedStartup(port), /Port in use/);
  child.kill("SIGTERM");
  assert.deepEqual(await closed, [0, null]);
  await client.refresh();
  assert.equal(states.at(-1), "unavailable");
});
