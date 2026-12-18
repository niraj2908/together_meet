import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import type { TestContext } from "node:test";
import { isAuthResult } from "../../packages/contracts/src/index.ts";
import { createApp } from "../../apps/api/src/app.ts";
import { prefix } from "../../apps/api/src/auth.ts";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { Database } from "../../apps/api/src/database/pool.ts";
import { meetingCommand } from "../../apps/api/src/database/meetings.ts";
import { SessionHandle } from "../../apps/api/src/database/sessions.ts";
import { seed, reserve, sql } from "./fixtures.ts";

export async function authenticationTests(t: TestContext, owner: Database, runtime: Database) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  assert.ok(address && typeof address === "object");
  socket.close();
  await once(socket, "close");
  const app = createApp({ environment: "test", port: address.port });
  const issuer = new Database("test", "issuer");
  const email = `${randomUUID()}+test@example.invalid`;
  const password = `  संवाद 🌊 ${"cafe\u0301 ".repeat(12)}${randomBytes(18).toString("base64url")}`;
  const credentials = { email, password };
  const origin = await app.listen({ host: "127.0.0.1", port: address.port });
  async function request(
    route: string,
    cookie = "",
    csrf = "",
    payload?: unknown,
    extra: Record<string, string> = {},
  ) {
    const headers: Record<string, string> = {
      origin,
      "content-type": "application/json",
      ...extra,
    };
    if (cookie) headers.cookie = cookie;
    if (csrf) headers["x-csrf-token"] = csrf;
    if (headers.origin === "") delete headers.origin;
    const response = await fetch(`${origin + prefix}/${route}`, {
      headers,
      ...(payload === undefined
        ? {}
        : {
            method: "POST",
            body: typeof payload === "string" ? payload : JSON.stringify(payload),
          }),
    });
    const body = await response.text();
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.ok(
      !body.includes(password) &&
        !body.includes("verifier") &&
        !body.includes("stack") &&
        !body.includes("salt"),
    );
    const result: unknown = JSON.parse(body);
    const cookies = response.headers.getSetCookie();
    const pair = cookies.find((v) => !v.includes("Max-Age=0"))?.split(";")[0] ?? "";
    const token = pair.split("=")[1];
    assert.ok(!token || !body.includes(token));
    return { status: response.status, result, cookies, pair, body };
  }
  async function guest() {
    const r = await request("session");
    assert.ok(isAuthResult(r.result) && "state" in r.result && r.result.state === "guest");
    return { cookie: r.pair, csrf: r.result.csrf };
  }
  try {
    await t.test(
      "loopback rejects invalid request metadata, bodies, origin and CSRF before authentication",
      async () => {
        const a = await guest(),
          b = await guest();
        for (const header of [
          { origin: "" },
          { origin: "null" },
          { origin: "https://wrong.invalid" },
          { "x-forwarded-host": "localhost" },
          { "sec-fetch-site": "cross-site" },
        ] as Record<string, string>[])
          assert.equal((await request("login", a.cookie, a.csrf, credentials, header)).status, 403);
        for (const token of ["", b.csrf, "invalid"])
          assert.equal((await request("register", a.cookie, token, credentials)).status, 403);
        for (const h of [
          { "content-type": "text/plain" },
          { "content-encoding": "gzip" },
        ] as Record<string, string>[])
          assert.equal((await request("register", a.cookie, a.csrf, credentials, h)).status, 415);
        for (const payload of [
          "{",
          [],
          { ...credentials, verified: true },
          { ...credentials, role: "host" },
          { ...credentials, account: randomUUID() },
          { email: 2, password },
          '{"email":"a","email":"b","password":"x"}',
          { email: "bad", password },
          { email, password: "short" },
          { email, password: " ".repeat(15) },
        ])
          assert.equal((await request("register", a.cookie, a.csrf, payload)).status, 400);
        assert.equal((await request("register", a.cookie, a.csrf, "x".repeat(8193))).status, 413);
        assert.equal((await request("session?extra=1")).status, 403);
        const health = await fetch(`${origin}/health/ready`, { method: "POST", body: "{}" });
        assert.equal(health.status, 413);
        await health.text();
      },
    );
    await t.test(
      "racing enrollment converges, duplicate enrollment never replaces a verifier",
      async () => {
        const a = await guest(),
          b = await guest();
        const register = (client: typeof a, data: typeof credentials) =>
          request("register", client.cookie, client.csrf, data);
        const [first, second] = await Promise.all([
          register(a, credentials),
          register(b, { email: email.toUpperCase(), password }),
        ]);
        assert.equal(first.status, 202);
        assert.equal(second.status, 202);
        assert.deepEqual(first.result, { state: "registered" });
        assert.equal(first.body, second.body);
        const dup = await register(a, { email, password: `${password}changed` });
        assert.equal(dup.status, 202);
        assert.equal(dup.body, first.body);
        const records = await sql(
          owner,
          "SELECT e.verified,p.* FROM tm.email_identity e JOIN tm.password_credential p USING(account) WHERE email=$1",
          [email],
        );
        assert.equal(records.length, 1);
        assert.equal(records[0].verified, false);
        assert.equal(records[0].profile, 1);
        assert.equal(records[0].salt.length, 16);
        assert.equal(records[0].verifier.length, 32);
        assert.ok(!JSON.stringify(records).includes(password));
        const twin = email.replace("+test", "+other");
        assert.equal((await register(b, { email: twin, password })).status, 202);
        const [other] = await sql(
          owner,
          "SELECT p.salt,p.verifier FROM tm.password_credential p JOIN tm.email_identity e USING(account) WHERE email=$1",
          [twin],
        );
        assert.ok(
          !records[0].salt.equals(other.salt) && !records[0].verifier.equals(other.verifier),
        );
      },
    );
    await t.test(
      "uniform login failure, fresh cookie, session restoration, logout and stale replay",
      async () => {
        const a = await guest();
        const wrong = await request("login", a.cookie, a.csrf, {
          email,
          password: `${password}changed`,
        });
        const unknown = await request("login", a.cookie, a.csrf, {
          email: "missing@example.invalid",
          password,
        });
        assert.equal(wrong.status, 401);
        assert.equal(unknown.status, 401);
        assert.deepEqual(wrong.result, { error: "invalid_credentials" });
        assert.equal(wrong.body, unknown.body);
        const attempts = await Promise.all(
          [1, 2].map(() =>
            request("login", a.cookie, a.csrf, { email, password: password.normalize("NFC") }),
          ),
        );
        assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 403]);
        const signed = attempts.find((r) => r.status === 200);
        assert.ok(signed);
        assert.ok(
          isAuthResult(signed.result) &&
            "state" in signed.result &&
            signed.result.state === "signed_in" &&
            !signed.result.verified,
        );
        const proof = signed.result.csrf;
        assert.ok(signed.result.email === email && proof !== a.csrf);
        assert.ok(
          signed.cookies.some(
            (c) =>
              c.includes("HttpOnly") &&
              c.includes("SameSite=Lax") &&
              c.includes("Path=/") &&
              !c.includes("Domain="),
          ),
        );
        assert.ok(!signed.pair.includes(a.cookie.split("=")[1] ?? ""));
        assert.equal((await request("session", `${signed.pair}; ${signed.pair}`)).status, 403);
        assert.equal((await request("login", a.cookie, a.csrf, credentials)).status, 403);
        const raw = signed.pair.split("=")[1];
        assert.ok(raw);
        const handle = SessionHandle.parse(raw);
        assert.ok(handle);
        const [stored] = await sql(
          owner,
          "SELECT s.digest FROM tm.account_session s JOIN tm.email_identity e USING(account) WHERE email=$1",
          [email],
        );
        assert.ok(
          stored.digest.equals(
            createHash("sha256").update(SessionHandle.parameter(handle)).digest(),
          ),
        );
        const q = await seed(owner);
        assert.equal(
          (await meetingCommand(runtime, { ...reserve(q), session: handle })).code,
          "denied",
        );
        assert.ok((await request("session", signed.pair)).body === signed.body);
        assert.equal((await request("logout", signed.pair, a.csrf, {})).status, 403);
        const b = await guest();
        const another = await request("login", b.cookie, b.csrf, {
          email: email.replace("+test", "+other"),
          password,
        });
        assert.ok(
          isAuthResult(another.result) &&
            "state" in another.result &&
            another.result.state === "signed_in",
        );
        assert.ok(another.result.email !== email);
        assert.equal((await request("logout", signed.pair, another.result.csrf, {})).status, 403);
        const out = await request("logout", signed.pair, proof, {});
        assert.equal(out.status, 200);
        assert.ok(
          out.cookies.some((c) => c.startsWith("tm-local-account=") && c.includes("Max-Age=0")),
        );
        const replay = await request("session", signed.pair);
        assert.ok(
          isAuthResult(replay.result) &&
            "state" in replay.result &&
            replay.result.state === "guest",
        );
        assert.equal((await request("logout", signed.pair, proof, {})).status, 403);
        assert.ok((await request("session", another.pair)).body === another.body);
        const malformed = await request("session", "tm-local-account=broken");
        assert.ok(
          isAuthResult(malformed.result) &&
            "state" in malformed.result &&
            malformed.result.state === "guest",
        );
      },
    );
    await t.test(
      "temporary request limit, transactional rollback and role separation",
      async () => {
        const a = await guest();
        for (let i = 0; i < 9; i++) {
          const attempt = await request("login", a.cookie, a.csrf, {
            email: "limited@example.invalid",
            password,
          });
          assert.equal(attempt.status, i === 8 ? 429 : 401);
        }
        for (const role of [issuer, runtime]) {
          for (const query of [
            "SELECT * FROM tm.password_credential",
            "SELECT * FROM tm.email_identity",
            "SELECT * FROM tm.account_session",
            "SELECT tm.issue_session(NULL,NULL)",
          ])
            await assert.rejects(sql(role, query), /database_42501/);
        }
        await assert.rejects(
          sql(runtime, "SELECT * FROM tm.password_for($1)", [email]),
          /database_42501/,
        );
        await assert.rejects(
          sql(runtime, "SELECT tm.password_session(NULL,NULL,NULL)"),
          /database_42501/,
        );
        await assert.rejects(sql(runtime, "SELECT tm.enroll(NULL,NULL,NULL)"), /database_42501/);
        await assert.rejects(
          sql(issuer, "SELECT tm.command(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"),
          /database_42501/,
        );
        const absent = "rollback@example.invalid";
        await assert.rejects(
          issuer.transaction(async (c) => {
            await c.query("SELECT tm.enroll($1,$2,$3)", [absent, randomBytes(16), randomBytes(32)]);
            throw new DatabaseError("abort_registration");
          }),
          /abort_registration/,
        );
        assert.equal(
          (await sql(owner, "SELECT 1 FROM tm.email_identity WHERE email=$1", [absent])).length,
          0,
        );
        assert.equal(
          (
            await sql(issuer, "SELECT tm.password_session($1,$2,$3) AS info", [
              email,
              randomBytes(32),
              randomBytes(32),
            ])
          )[0].info,
          null,
        );
        assert.equal(issuer.busy, 0);
      },
    );
  } finally {
    await app.close();
    await issuer.close();
  }
}

export async function offlineAuth() {
  const app = createApp({ environment: "test", port: 5173 });
  try {
    const reply = await app.inject({
      url: `${prefix}/session`,
      headers: {
        host: "127.0.0.1:5173",
        cookie: `tm-local-account=${randomBytes(32).toString("base64url")}`,
      },
    });
    assert.equal(reply.statusCode, 503);
    assert.deepEqual(reply.json(), { error: "unavailable" });
  } finally {
    await app.close();
  }
}
