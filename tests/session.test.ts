import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import { createApp } from "../apps/api/src/app.ts";
import { SessionHandle } from "../apps/api/src/database/sessions.ts";

test("handles round-trip only as canonical unpadded 32-byte base64url", () => {
  const handle = SessionHandle.create();
  const raw = SessionHandle.parameter(handle);
  const encoded = raw.toString("base64url");
  assert.equal(raw.length, 32);
  const parsed = SessionHandle.parse(encoded);
  assert.ok(parsed);
  assert.ok(SessionHandle.parameter(parsed).equals(raw));
  assert.ok(!SessionHandle.parameter(SessionHandle.create()).equals(raw));
  assert.equal(JSON.stringify(handle), "{}");
  assert.ok(!inspect(handle).includes(encoded));
  for (const invalid of [
    null,
    42,
    {},
    [""],
    "",
    `${encoded}=`,
    `${encoded}\n`,
    encoded.slice(1),
    `${encoded.slice(0, 42)}B`,
    "/".repeat(43),
  ]) {
    assert.equal(SessionHandle.parse(invalid), null);
  }
  assert.throws(
    () => SessionHandle.parameter(Object.create(SessionHandle.prototype)),
    /invalid_session_handle/,
  );
});

test("session infrastructure exposes no login endpoint, cookie, CORS or body exception", async (t) => {
  const app = createApp();
  t.after(() => app.close());
  for (const url of ["/api/auth/session", "/api/auth/sign-in", "/session", "/logout"]) {
    const missing = await app.inject({ url, method: "POST" });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.headers["set-cookie"], undefined);
    const foreign = await app.inject({
      url,
      method: "POST",
      headers: { origin: "https://other.invalid" },
    });
    assert.equal(foreign.statusCode, 403);
    assert.equal(foreign.headers["access-control-allow-origin"], undefined);
    const blocked = await app.inject({ url, method: "POST", payload: { account: "untrusted" } });
    assert.equal(blocked.statusCode, 413);
    assert.deepEqual(blocked.json(), { error: "body_not_allowed" });
  }
});
