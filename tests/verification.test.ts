import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createApp } from "../apps/api/src/app.ts";
import { verificationInput, isVerificationState } from "../packages/contracts/src/index.ts";

test("verification contracts reject actor injection, wrong purposes and ambiguous proof formats", () => {
  const currentPassword = randomBytes(24).toString("hex");
  const body = {
    currentPassword,
    newPassword: randomBytes(24).toString("hex"),
    code: randomBytes(24).toString("base64url"),
  };
  assert.ok(verificationInput("email-status", {}));
  assert.ok(verificationInput("email-request", { currentPassword }));
  assert.ok(verificationInput("email-confirm", body));
  for (const item of [
    null,
    [],
    { ...body, email: "user@example.invalid" },
    { ...body, purpose: "recovery" },
    { ...body, verified: "true" },
    { ...body, code: "a".repeat(31) },
    { ...body, code: `${body.code}=` },
    { ...body, currentPassword: "" },
    { ...body, code: 42 },
  ])
    assert.ok(!verificationInput("email-confirm", item));
  assert.ok(!verificationInput("email-request", body));
  assert.ok(!verificationInput("email-status", { currentPassword }));
  const result = { state: "verification", phase: "pending", remainingMs: 900000, retryMs: 60000 };
  assert.ok(isVerificationState(result));
  for (const item of [
    { ...result, digest: "" },
    { ...result, remainingMs: 0 },
    { ...result, retryMs: Infinity },
    { ...result, phase: "verified" },
    { ...result, remainingMs: 900001 },
  ])
    assert.ok(!isVerificationState(item));
});
test("offline delivery cannot be mounted on development and anonymous previews do not act", async () => {
  const offlineDelivery = {
    async deliver() {
      throw new Error();
    },
  };
  assert.throws(
    () => createApp({ port: 5192, environment: "dev", offlineDelivery }),
    /isolated_delivery_only/,
  );
  const app = createApp({ port: 5192, environment: "dev" });
  try {
    for (const method of ["GET", "HEAD", "POST"] as const) {
      const res = await app.inject({
        method,
        url: "/api/v1/auth/email-confirm",
        headers: {
          host: "127.0.0.1:5192",
          origin: "http://127.0.0.1:5192",
          "content-type": "application/json",
        },
      });
      assert.equal(res.statusCode, method === "POST" ? 403 : 404);
      assert.equal(res.headers["cache-control"], "no-store");
    }
  } finally {
    await app.close();
  }
});
