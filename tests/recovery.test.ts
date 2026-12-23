import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app.ts";
import { recoveryProof } from "../apps/api/src/recovery.ts";
import {
  isRecoveryState,
  recoveryActions,
  recoveryInput,
  securityInput,
} from "../packages/contracts/src/index.ts";

test("strict reset and deletion contracts keep identities and purposes separate", () => {
  const email = "test@example.invalid";
  const code = randomBytes(48).toString("base64url");
  const body = { email, code, newPassword: randomUUID() };
  assert.ok(recoveryInput("forgot-password", { email }));
  assert.ok(recoveryInput("reset-password", body));
  for (const item of [
    null,
    [],
    { ...body, email: "bad" },
    { ...body, code: code.slice(0, 32) },
    { ...body, code: `${code}=` },
    { ...body, account: randomUUID() },
    { ...body, verified: "yes" },
    { ...body, currentPassword: randomUUID() },
  ])
    assert.ok(!recoveryInput("reset-password", item));
  assert.ok(!recoveryInput("forgot-password", body));
  assert.ok(!isRecoveryState({ state: "requested", code }));
  const currentPassword = randomUUID();
  assert.ok(securityInput("delete-account", { currentPassword, confirmation: "delete" }));
  assert.ok(!securityInput("delete-account", { currentPassword }));
  assert.ok(!securityInput("delete-account", { currentPassword, confirmation: "yes" }));
  const proof = recoveryProof(email, code);
  assert.equal(proof.selector.length, 32);
  assert.equal(proof.digest.length, 32);
  assert.ok(!JSON.stringify(proof).includes(code));
});
test("signed-out recovery is unavailable without injected delivery and requires pre-login CSRF", async () => {
  const app = createApp({ environment: "dev", port: 5124 });
  try {
    const origin = "http://127.0.0.1:5124";
    const headers = { origin, host: origin.slice(7) };
    const bootstrap = await app.inject({ url: "/api/v1/auth/session", headers });
    const cookie = `tm-local-pre=${bootstrap.cookies[0]?.value}`;
    for (const action of recoveryActions) {
      const url = `/api/v1/auth/${action}`;
      for (const method of ["GET", "HEAD"] as const)
        assert.equal((await app.inject({ url, method, headers })).statusCode, 404);
      const payload =
        action === "recovery-status"
          ? {}
          : action === "forgot-password"
            ? { email: "user@example.invalid" }
            : {
                email: "user@example.invalid",
                code: randomBytes(48).toString("hex").slice(0, 64),
                newPassword: randomUUID(),
              };
      const send = (changes: Record<string, string>) =>
        app.inject({
          method: "POST",
          url,
          headers: { ...headers, cookie, "x-csrf-token": bootstrap.json().csrf, ...changes },
          payload,
        });
      for (const changes of [
        { "x-csrf-token": "" },
        { "x-csrf-token": randomUUID() },
        { origin: "http://localhost:5124" },
        { cookie: `${cookie}; tm-local-account=invalid` },
      ]) {
        assert.equal((await send(changes)).statusCode, 403);
      }
      const disabled = await send({});
      assert.equal(disabled.headers["cache-control"], "no-store");
      assert.deepEqual(disabled.json(), { state: "recovery_disabled" });
    }
  } finally {
    await app.close();
  }
});
