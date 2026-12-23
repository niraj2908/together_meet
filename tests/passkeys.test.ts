import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import {
  passkeyInput,
  passkeyList,
  passkeyOptions,
  passkeyLabel,
  trialOrigin,
} from "../packages/contracts/src/passkeys.ts";
import { createApp } from "../apps/api/src/app.ts";
import { prefix } from "../apps/api/src/auth.ts";

const random = () => randomBytes(32).toString("base64url");

test("passkey contracts require deliberate management intent and bounded private outputs", () => {
  const input = { confirmation: "passkey-enroll", currentPassword: random() };
  assert.ok(passkeyInput("passkey-enroll", input));
  assert.equal(passkeyInput("passkey-remove", input), null);
  const reference = randomUUID();
  const remove = { ...input, confirmation: "passkey-remove", reference };
  assert.ok(passkeyInput("passkey-remove", remove));
  for (const extra of [
    { account: reference },
    { reference: "x" },
    { confirmation: "" },
    { currentPassword: "" },
  ])
    assert.equal(passkeyInput("passkey-remove", { ...remove, ...extra }), null);
  const label = "मेरी कुंजी";
  assert.ok(passkeyLabel(label));
  for (const x of ["x\n", "\u202e", "🙂", "<a>", "x".repeat(33)]) assert.ok(!passkeyLabel(x));
  const item = { label, reference, created: Date.now() };
  assert.ok(passkeyList([item]));
  assert.ok(!passkeyList([{ ...item, credential: random() }]));
  assert.ok(!passkeyList(Array(6).fill(item)));
});

test("discoverable options omit account selectors and proofs cannot cross ceremonies", () => {
  const challenge = random(),
    userHandle = random();
  assert.ok(passkeyOptions({ challenge }, false));
  assert.ok(!passkeyOptions({ challenge, userHandle }, false));
  assert.ok(passkeyOptions({ challenge, userHandle, exclude: [random()] }, true));
  assert.equal(passkeyInput("passkey-login", { email: "x" }), null);
  const common = { challenge, id: random(), clientDataJSON: random() };
  const registration = { ...common, label: "", attestationObject: random() };
  const assertion = { ...common, userHandle, signature: random(), authenticatorData: random() };
  assert.ok(passkeyInput("passkey-register", registration));
  assert.ok(passkeyInput("passkey-assert", assertion));
  assert.equal(passkeyInput("passkey-register", assertion), null);
  assert.equal(passkeyInput("passkey-assert", registration), null);
  for (const extra of [
    { challenge: "" },
    { id: "abc=" },
    { userHandle: "" },
    { signature: "x".repeat(1025) },
    { rp: "localhost" },
  ])
    assert.equal(passkeyInput("passkey-assert", { ...assertion, ...extra }), null);
});

test("ordinary loopback cannot enable the synthetic RP or accept trial requests", async () => {
  assert.throws(
    () => createApp({ environment: "dev", port: 5219, passkeyTrial: true }),
    /isolated_passkeys_only/,
  );
  assert.throws(
    () => createApp({ environment: "test", port: 5173, passkeyTrial: true }),
    /isolated_passkeys_only/,
  );
  const app = createApp({ environment: "dev", port: 5173 });
  try {
    const response = await app.inject({
      method: "POST",
      url: `${prefix}/passkey-login`,
      headers: { origin: trialOrigin, host: trialOrigin.slice(7) },
      payload: {},
    });
    assert.equal(response.statusCode, 403);
    assert.ok(!app.hasRoute({ method: "POST", url: `${prefix}/passkey-assert` }));
  } finally {
    await app.close();
  }
});
