import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";
import { host } from "../../apps/api/src/config.ts";
import { controlPath } from "../../packages/contracts/src/control.ts";
import { connection, type Status } from "../../apps/web/src/connection.ts";

const dev = ["--conditions=source", "tools/watch.ts"];

function rejectedStartup(port: string, settings: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, dev, {
    env: { ...process.env, API_PORT: port, ...settings },
    timeout: 10000,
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
  rejectedStartup("5173", { TM_DB_TEST: "sensitive" });
  rejectedStartup("5173", { NODE_ENV: "production" });
});

test("development origin serves the client, rejects a second process and releases the port", {
  timeout: 30000,
}, async (t) => {
  const probe = createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  const address = probe.address();
  assert.ok(address && typeof address === "object");
  const port = String(address.port);
  const origin = `http://${host}:${port}`;
  await new Promise<void>((resolve) => probe.close(() => resolve()));

  const index = "apps/web/dist/index.html";
  const production = () => (existsSync(index) ? readFileSync(index, "utf8") : undefined);
  const previous = production();
  const child = spawn(process.execPath, dev, {
    env: { ...process.env, API_PORT: port, VITE_TEST_SECRET: "sensitive-fixture" },
    timeout: 25000,
  });
  const closed = once(child, "close");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  });
  const output = createInterface({ input: child.stdout });
  const [first] = await Promise.race([once(output, "line"), closed]);
  assert.equal(first, JSON.stringify({ event: "listening", url: origin }));
  assert.equal(production(), previous, "dev must not replace production HTML");
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(String(page.headers.get("content-security-policy")), /connect-src 'self'/);
  const previewPolicy =
    "camera=(self), microphone=(self), speaker-selection=(self), display-capture=(), geolocation=()";
  assert.equal(page.headers.get("permissions-policy"), previewPolicy);
  for (const path of ["/signup", "/security", "/host", "/guest"])
    assert.equal((await fetch(origin + path)).headers.get("permissions-policy"), previewPolicy);
  for (const path of ["/diagnostics", "/health/live", "/health/ready", "/api/v1/auth/session"]) {
    const res = await fetch(origin + path);
    assert.match(
      res.headers.get("permissions-policy") ?? "",
      /camera=\(\), microphone=\(\), .*display-capture=\(\), geolocation=\(\)/,
    );
    await res.arrayBuffer();
  }
  const html = await page.text();
  for (const method of ["GET", "HEAD"]) {
    const preview = await fetch(`${origin}/join`, { method });
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get("permissions-policy"), previewPolicy);
    assert.equal(preview.headers.get("cache-control"), "no-store");
    assert.equal(preview.headers.get("referrer-policy"), "no-referrer");
    assert.equal(preview.headers.get("set-cookie"), null);
    assert.equal(await preview.text(), method === "GET" ? html : "");
  }
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script);
  const asset = await fetch(origin + script);
  assert.equal(asset.status, 200);
  const code = await asset.text();
  assert.match(code, /__updates/);
  assert.doesNotMatch(code, /sensitive-fixture|@fastify|node:fs|\/@fs\/|__VITE_PRELOAD__/);
  assert.ok(!code.includes(process.cwd()));
  assert.ok(!code.includes("Sign out other sessions"), "settings must load on demand");
  assert.ok(
    !code.includes("Device preview") && !code.includes("createMediaStreamSource"),
    "preview code stays lazy",
  );
  assert.ok(!code.includes("Copy invitation text"), "meetings must load on demand");
  assert.ok(!code.includes("Accept ownership"), "transfer UI must stay lazy");
  for (const op of ["transfer-offer", "transfer-cancel", "transfer-accept", "transfer-decline"]) {
    const response = await fetch(origin + controlPath + op, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "forbidden" });
  }
  assert.ok(!code.includes("Backend connected"), "diagnostics must load on demand");
  const denied = await fetch(`${origin}/__updates`, {
    headers: { origin: "https://example.org", accept: "text/event-stream" },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const wrongHost = request(origin, { headers: { host: "untrusted.invalid" } });
  const response = once(wrongHost, "response");
  wrongHost.end();
  const [blocked] = await response;
  blocked.resume();
  assert.equal(blocked.statusCode, 403);
  const stream = await fetch(`${origin}/__updates`, { headers: { accept: "text/event-stream" } });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("content-type") ?? "", /^text\/event-stream/);
  assert.equal(stream.headers.get("cache-control"), "no-store");
  const reader = stream.body?.pipeThrough(new TextDecoderStream()).getReader();
  assert.ok(reader);
  let update = "";
  while (update.split("\n\n").length < 3) {
    const chunk: ReadableStreamReadResult<string> = await reader.read();
    assert.ok(!chunk.done);
    update += chunk.value;
    assert.ok(update.length < 1024);
  }
  assert.ok(update.endsWith(`data: ${script}\n\n`));
  // One live stream above, seven additional slots, then a bounded rejection.
  const subscribers: Response[] = [];
  try {
    for (let i = 0; i < 7; i++) {
      const next = await fetch(`${origin}/__updates`, { headers: { accept: "text/event-stream" } });
      subscribers.push(next);
      assert.equal(next.status, 200);
    }
    const excess = await fetch(`${origin}/__updates`, { headers: { accept: "text/event-stream" } });
    assert.equal(excess.status, 503);
    assert.deepEqual(await excess.json(), { error: "updates_busy" });
  } finally {
    await Promise.all(subscribers.map((s) => s.body?.cancel()));
  }
  assert.match(update, /^data: \/assets\/[\w-]+\.css\n\ndata: \/assets\/[\w-]+\.js/);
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
  const stopped = once(output, "line");
  child.kill("SIGTERM");
  assert.equal((await stopped)[0], JSON.stringify({ event: "stopped" }));
  assert.deepEqual(await closed, [0, null]);
  assert.equal((await reader.read()).done, true);
  await client.refresh();
  assert.equal(states.at(-1), "unavailable");
  probe.listen(address.port, host);
  await once(probe, "listening");
  await new Promise<void>((resolve) => probe.close(() => resolve()));
});
