import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import {
  canonicalEmail,
  isAuthResult,
  isCredentials,
  isSessionList,
  securityInput,
  passwordProblem,
} from "../packages/contracts/src/index.ts";
import { budget, cookie } from "../apps/api/src/auth.ts";
import { derive } from "../apps/api/src/database/accounts.ts";

test("canonical mailbox preserves dots and tags and rejects invalid addresses", () => {
  assert.equal(canonicalEmail(" Alice.Test+Room@EXAMPLE.org "), "alice.test+room@example.org");
  for (const email of [
    "bad",
    "a@b",
    "a@@example.com",
    ".a@example.org",
    "a..b@example.org",
    "a@-bad.com",
    "a@é.com",
    "a @b.org",
    `${"x".repeat(65)}@example.org`,
  ])
    assert.equal(canonicalEmail(email), null);
});
test("passphrases count normalized code points and enforce byte boundaries without truncating", () => {
  assert.equal(passwordProblem(`${"x".repeat(13)}🌊`), "password_short");
  assert.equal(passwordProblem(`${"x".repeat(13)}e\u0301`), "password_short");
  assert.equal(passwordProblem(`${"x".repeat(14)}🌊`), null);
  assert.equal(passwordProblem("waves ".repeat(20)), null);
  assert.equal(passwordProblem("🌊🌱".repeat(128)), null);
  assert.equal(passwordProblem(`${"🌊🌱".repeat(128)}x`), "password_size");
  assert.equal(passwordProblem(`${"x".repeat(14)}\ud800`), "password_size");
  assert.equal(passwordProblem("123456789012345"), "password_common");
});
test("closed auth contracts reject extra authority and unexpected session values", () => {
  const email = "sample@example.org";
  assert.ok(!isCredentials({ email, password: "", role: "host" }));
  assert.ok(!isAuthResult({ state: "guest", csrf: "bad" }));
  assert.ok(!isAuthResult({ state: "registered", handle: "bad" }));
  assert.ok(!isAuthResult({ error: "stacktrace" }));
  assert.ok(
    !isAuthResult({
      state: "signed_in",
      email,
      verified: "true",
      csrf: randomBytes(32).toString("base64url"),
    }),
  );
  assert.ok(
    !isAuthResult({
      state: "signed_in",
      email,
      verified: false,
      csrf: randomBytes(32).toString("base64url"),
      account: 1,
    }),
  );
});
test("session contracts are bounded and reject extra secrets or authority", () => {
  const reference = "f1bb9726-b36c-4867-8eee-06c214232b1e";
  const currentPassword = randomBytes(20).toString("hex");
  const item = { reference, created: 10, activity: 20, expires: 1800020, current: true };
  const list = {
    state: "sessions",
    verified: false,
    email: "demo@example.invalid",
    sessions: [item],
    truncated: false,
  };
  assert.ok(isSessionList(list));
  for (const sessions of [
    [],
    [{ ...item, current: false }],
    [{ ...item, digest: "" }],
    [{ ...item, expires: 10 }],
    [item, { ...item, current: false }],
    Array(51).fill(item),
  ])
    assert.ok(!isAuthResult({ ...list, sessions }));
  assert.ok(!isAuthResult({ ...list, account: reference }));
  assert.ok(securityInput("revoke", { reference, currentPassword }));
  assert.ok(!securityInput("revoke", { reference, currentPassword, role: "host" }));
  assert.ok(
    !securityInput("change-password", { currentPassword, newPassword: [], account: reference }),
  );
  assert.ok(!securityInput("revoke-all", { reference, currentPassword }));
  assert.ok(!securityInput("revoke-others", { currentPassword: "" }));
});
test("host-only HTTPS cookie and bounded temporary throttling", () => {
  const https = cookie("https", "sid", "", 0);
  assert.match(https, /^__Host-.*Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  assert.doesNotMatch(https, /Domain/i);
  const admit = budget();
  for (let i = 0; i < 8; i++) assert.ok(admit("one", 0));
  assert.ok(!admit("one", 59999));
  for (let i = 0; i < 32; i++) assert.ok(admit(String(i), 59999));
  assert.ok(!admit("else", 59999));
  assert.ok(admit("one", 60000));
});
test("native Argon2id work is bounded and salts produce independent verifiers", async () => {
  const pw = randomBytes(30).toString("hex");
  const work = [derive(pw, randomBytes(16)), derive(pw, randomBytes(16))] as const;
  await assert.rejects(derive(pw, randomBytes(16)), /hash_busy/);
  const [a, b] = await Promise.all(work);
  assert.equal(a.length, 32);
  assert.ok(!a.equals(b));
});
