import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  consentLocation,
  externalInput,
  externalStatus,
} from "../packages/contracts/src/external.ts";
import { createApp } from "../apps/api/src/app.ts";
import { callbackParams, callbackPath } from "../apps/api/src/external.ts";
import { providerFixture } from "./provider-fixture.ts";

const secret = () => randomBytes(32).toString("base64url");
const input = (provider: "google" | "github") => ({
  verifier: secret(),
  state: secret(),
  nonce: secret(),
  redirect: `http://127.0.0.1:5217${callbackPath(provider)}`,
  link: false,
});

test("external contracts are closed and callback parsing rejects mix-up, duplicate and ambiguous parameters", () => {
  assert.ok(!externalInput("external-link", { provider: "google", currentPassword: secret() }));
  assert.ok(!externalInput("external-status", { id: "1" }));
  assert.ok(!externalInput("external-login", { provider: "google", next: "/host" }));
  assert.ok(!externalInput("external-login", { provider: "other" }));
  assert.ok(!externalStatus({ state: "providers", linked: ["github", "github"], enabled: [] }));
  assert.ok(!consentLocation("https://github.com.evil.invalid/login/oauth/authorize?", "github"));
  assert.ok(!consentLocation("//evil.invalid", "google"));
  const prefix = `${callbackPath("google")}?state=${secret()}`;
  assert.ok(callbackParams("google", `${prefix}&code=a`));
  for (const suffix of [
    "",
    "&code=a&error=denied",
    "&code=a&code=b",
    "&code=%00",
    "&code=a&next=/",
    "&code=a&state=x",
    "&code=a&iss=https://github.com",
  ])
    assert.ok(!callbackParams("google", prefix + suffix));
  assert.ok(!callbackParams("github", `${prefix}&code=a`));
});

test("normal operation rejects fixture injection and leaves external authentication disabled", async () => {
  assert.throws(
    () => createApp({ environment: "dev", port: 5223, testProviders: {} }),
    /isolated_providers_only/,
  );
  const app = createApp({ environment: "dev", port: 5223 });
  try {
    const host = "127.0.0.1:5223";
    const first = await app.inject({ url: "/api/v1/auth/session", headers: { host } });
    const headers = {
      host,
      origin: `http://${host}`,
      cookie: `tm-local-pre=${first.cookies[0]?.value}`,
      "x-csrf-token": first.json().csrf,
    };
    const r = await app.inject({
      url: "/api/v1/auth/external-status",
      method: "POST",
      headers,
      payload: {},
    });
    assert.deepEqual(r.json(), { state: "providers", enabled: [], linked: [] });
    const deny = await app.inject({
      url: "/api/v1/auth/external-login",
      method: "POST",
      headers,
      payload: { provider: "google" },
    });
    assert.equal(deny.statusCode, 403);
    assert.equal(deny.cookies.length, 0);
  } finally {
    await app.close();
  }
});

test("Google validates signature, issuer, audience, lifetime, presenter, nonce, subject and link freshness", async () => {
  const { adapters, consent, control } = providerFixture();
  const client = adapters.google;
  const attempt = { ...input("google"), link: true };
  const url = client.authorize(attempt);
  assert.equal(url.searchParams.get("scope"), "openid email");
  assert.ok(url.searchParams.has("claims"));
  const exchange = () =>
    client.exchange({ ...attempt, issued: Date.now(), code: consent(url.searchParams) });
  assert.ok((await exchange()).subject === control.subject);
  for (const claims of [
    { iss: "https://github.com" },
    { aud: "other" },
    { aud: ["other"] },
    { azp: "other" },
    { nonce: "wrong" },
    { nonce: undefined },
    { iat: 1 },
    { iat: Date.now() },
    { exp: Math.floor(Date.now() / 1000) },
    { sub: "" },
    { sub: 1 },
    { auth_time: undefined },
    { auth_time: 1 },
    { auth_time: Date.now() },
    { at_hash: "wrong" },
  ]) {
    control.claims = claims;
    await assert.rejects(exchange());
  }
  control.claims = {};
  control.fault = "signature";
  await assert.rejects(exchange());
  control.fault = "";
  await assert.rejects(
    client.exchange({
      ...attempt,
      issued: Date.now(),
      verifier: secret(),
      code: consent(url.searchParams),
    }),
  );
});
test("GitHub uses the authenticated immutable ID with no private scopes and refuses link, revocation and excessive grants", async () => {
  const { adapters, consent, control } = providerFixture();
  const start = input("github");
  const url = adapters.github.authorize(start);
  assert.ok(url.searchParams.get("scope") === "");
  assert.throws(() => adapters.github.authorize({ ...start, link: true }));
  const exchange = () =>
    adapters.github.exchange({ ...start, issued: Date.now(), code: consent(url.searchParams) });
  assert.equal((await exchange()).subject, String(control.id));
  control.grants = "repo";
  await assert.rejects(exchange());
  assert.equal(control.accesses, 1);
  control.grants = "";
  control.fault = "revoked";
  await assert.rejects(exchange());
  control.fault = "";
  for (const id of [undefined, 0, -1, 123.4, "name", Number.MAX_SAFE_INTEGER + 1]) {
    control.id = id;
    await assert.rejects(exchange());
  }
});
