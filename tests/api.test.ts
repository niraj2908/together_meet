import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../apps/api/src/app.ts";
import { port } from "../apps/api/src/config.ts";

test("strict port defaults, bounds and malformed settings", () => {
  assert.equal(port(undefined, 5173), 5173);
  for (const value of ["1024", "65535"]) assert.equal(port(value, 5173), Number(value));
  for (const value of ["", "1e4", "0", "1023", "65536", "-1", "03000", " 3000", "3000x"])
    assert.throws(() => port(value, 5173));
});

test("live and initialized with private no-store headers", async (t) => {
  const app = createApp();
  t.after(() => app.close());
  for (const status of ["live", "ready"]) {
    const r = await app.inject({
      url: `/health/${status}`,
    });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json(), { status });
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(r.headers["referrer-policy"], "no-referrer");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["x-frame-options"], "DENY");
    assert.equal(r.headers["cross-origin-resource-policy"], "same-origin");
    assert.equal(r.headers["access-control-allow-origin"], undefined);
    assert.match(String(r.headers["content-security-policy"]), /frame-ancestors 'none'/);
    assert.match(
      String(r.headers["permissions-policy"]),
      /camera=\(\), microphone=\(\), display-capture=\(\)/,
    );
  }
});

test("an in-flight readiness check fails once draining starts", async () => {
  const app = createApp();
  const entered = Promise.withResolvers<void>();
  const draining = Promise.withResolvers<void>();
  app.addHook("preHandler", async () => {
    entered.resolve();
    await draining.promise;
  });
  app.addHook("preClose", async () => {
    draining.resolve();
  });
  const pending = app.inject("/health/ready").then((r) => r);
  await entered.promise;
  const close = app.close();
  const response = await pending;
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { status: "unavailable" });
  await close;
});

test("unknown route, malformed request and internal errors never echo input", async (t) => {
  const app = createApp();
  t.after(() => app.close());
  app.get("/throw", async () => {
    throw new Error("sensitive fixture");
  });
  for (const [path, code, error] of [
    ["/private?secret=fixture", 404, "not_found"],
    ["/secret%ff", 400, "bad_request"],
    ["/throw", 500, "internal_error"],
  ] as const) {
    const r = await app.inject(path);
    assert.equal(r.statusCode, code);
    assert.deepEqual(r.json(), { error });
    assert.equal(r.headers["cache-control"], "no-store");
  }
});

test("health endpoints allow only GET and reject bodies", async (t) => {
  const app = createApp();
  t.after(() => app.close());
  for (const method of ["POST", "OPTIONS", "PUT", "DELETE", "HEAD", "PATCH", "TRACE"] as const) {
    const r = await app.inject({ method, url: "/health/live?x=1" });
    assert.equal(r.statusCode, 405);
    assert.equal(r.headers.allow, "GET");
  }
  for (const payload of ["x", "x".repeat(2048)]) {
    const r = await app.inject({ method: "POST", url: "/health/ready", payload });
    assert.equal(r.statusCode, 413);
    assert.deepEqual(r.json(), { error: "body_not_allowed" });
  }
});
