import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { createApp } from "../../apps/api/src/app.ts";
import { prefix } from "../../apps/api/src/auth.ts";
import { login, register, secureAccount } from "../../apps/api/src/database/accounts.ts";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import { Database } from "../../apps/api/src/database/pool.ts";
import { SessionHandle, sessions } from "../../apps/api/src/database/sessions.ts";
import { verification } from "../../apps/api/src/verification.ts";
import { isVerificationState, isAuthResult } from "../../packages/contracts/src/index.ts";
import { sql } from "./fixtures.ts";

const secret = () => randomBytes(24).toString("base64url");
const digest = (code: string) =>
  createHash("sha256").update("verify-email:v1:").update(code).digest();
const allow = () => true;
export async function verificationTests(t: TestContext, owner: Database, runtime: Database) {
  const issuer = new Database("test", "issuer");
  const read = (text: string, args: unknown[] = []) => sql(owner, text, args);
  const currentPassword = secret(),
    newPassword = secret();
  const address = () => `${randomUUID()}@example.invalid`;
  const email = address(),
    other = address(),
    outside = `${randomUUID()}@other.invalid`;
  const sign = async (address: string, password = currentPassword) => {
    const result = await login(issuer, address, password);
    assert.ok(result);
    return result.handle;
  };
  let code = "",
    count = 0,
    fail = false;
  const inbox = {
    async deliver(to: string, value: string) {
      if (to !== email && to !== other) throw new Error();
      count++;
      code = value;
      if (fail) throw new Error("delivery_failed");
    },
  };
  const app = createApp({ environment: "test", port: 5186, offlineDelivery: inbox });
  try {
    for (const name of [email, other, outside]) await register(issuer, name, currentPassword);
    const a = await sign(email),
      b = await sign(email),
      x = await sign(other),
      foreign = await sign(outside);
    const origin = "http://127.0.0.1:5186";
    const headers = {
      host: origin.slice(7),
      origin,
      cookie: `tm-local-account=${SessionHandle.parameter(a).toString("base64url")}`,
    };
    const csrf = (await app.inject({ url: `${prefix}/session`, headers })).json().csrf;
    const post = async (
      op: string,
      payload: Record<string, string>,
      extra: Record<string, string> = {},
    ) => {
      const r = await app.inject({
        method: "POST",
        url: `${prefix}/email-${op}`,
        headers: { ...headers, "x-csrf-token": csrf, ...extra },
        payload,
      });
      assert.equal(r.headers["cache-control"], "no-store");
      assert.ok(
        ![code, currentPassword, newPassword, csrf].some(
          (value) => value && r.body.includes(value),
        ),
      );
      const body: unknown = r.json();
      assert.ok(isAuthResult(body) || isVerificationState(body));
      return {
        status: r.statusCode,
        outcome:
          "error" in body ? body.error : body.state === "verification" ? body.phase : body.state,
      };
    };
    const request = (h: SessionHandle) =>
      verification(issuer, h, { action: "email-request", currentPassword }, inbox, allow);
    const confirm = (h: SessionHandle, value: string) =>
      verification(
        issuer,
        h,
        { action: "email-confirm", currentPassword, newPassword, code: value },
        inbox,
        allow,
      );
    const age = async (name: string, ms: number) =>
      read(
        `UPDATE tm.email_challenge SET
      issued=issued-$2,deadline=deadline-$2,window_start=window_start-$2 WHERE address=$1`,
        [name, ms],
      );
    const state = async (name: string) =>
      (await read("SELECT * FROM tm.email_challenge WHERE address=$1", [name]))[0];
    await t.test(
      "issuer-only execution, isolated addresses, CSRF, origin and current-password proof",
      async () => {
        for (const db of [runtime, issuer])
          await assert.rejects(sql(db, "SELECT * FROM tm.email_challenge"), /database_42501/);
        await assert.rejects(
          sql(runtime, "SELECT tm.email_proof('status',NULL,NULL,NULL,NULL,NULL,NULL)"),
          /database_42501/,
        );
        await assert.rejects(sql(runtime, "SELECT tm.clean_email_challenges()"), /database_42501/);
        const disabled = await verification(
          issuer,
          a,
          { action: "email-request", currentPassword },
          undefined,
          allow,
        );
        assert.ok(isVerificationState(disabled) && disabled.phase === "unavailable");
        const denied = await request(foreign);
        assert.ok(isVerificationState(denied) && denied.phase === "unavailable");
        const direct = await sql(
          issuer,
          "SELECT tm.email_proof('status',$1,$2,NULL,NULL,NULL,NULL) AS result",
          [SessionHandle.parameter(foreign), outside],
        );
        assert.equal(direct[0].result, "invalid_proof");
        for (const extra of [
          { "x-csrf-token": "" },
          { "x-csrf-token": secret() },
          { origin: "http://localhost:5186" },
        ]) {
          assert.equal((await post("request", { currentPassword }, extra)).status, 403);
          assert.equal(
            (await post("confirm", { currentPassword, newPassword, code: secret() }, extra)).status,
            403,
          );
        }
        assert.equal(
          (await post("request", { currentPassword, account: randomUUID() })).status,
          400,
        );
        assert.equal(
          (await post("request", { currentPassword: secret() })).outcome,
          "invalid_credentials",
        );
        assert.equal(count, 0);
      },
    );
    await t.test(
      "failure is unusable, resend cooldown and concurrent replacement have a single winner",
      async () => {
        fail = true;
        assert.equal((await post("request", { currentPassword })).outcome, "failed");
        assert.equal((await state(email)).digest, null);
        assert.equal(await confirm(a, code), "invalid_proof");
        assert.equal(await request(a), "limited");
        fail = false;
        await age(email, 61000);
        const start = performance.now();
        const result = await Promise.all([
          post("request", { currentPassword }),
          post("request", { currentPassword }),
        ]);
        t.diagnostic(`two request ms ${(performance.now() - start).toFixed(1)}`);
        assert.deepEqual(result.map((r) => r.status).sort(), [200, 429]);
        assert.equal(count, 2);
        const previous = code;
        await age(email, 61000);
        assert.equal((await post("request", { currentPassword })).outcome, "pending");
        assert.ok(code !== previous);
        assert.equal(await confirm(a, previous), "invalid_proof");
        assert.equal(await confirm(b, code), "invalid_proof");
        assert.equal(await confirm(x, code), "invalid_proof");
        const row = await state(email);
        assert.equal(Number(row.deadline) - Number(row.issued), 900000);
        assert.ok(row.digest.equals(digest(code)) && !JSON.stringify(row).includes(code));
        assert.equal(row.attempts, 1);
        await age(email, 61000);
        assert.equal(await request(a), "limited");
        assert.equal((await post("status", {})).outcome, "pending");
      },
    );
    await t.test(
      "database clock boundary and rollback preserve the original verification and password state",
      async () => {
        const row = await state(email);
        const credential = (
          await read("SELECT verifier FROM tm.password_credential WHERE account=$1", [row.account])
        )[0];
        for (const offset of [0, -1]) {
          await assert.rejects(
            owner.transaction(async (c) => {
              const ms = Number(row.deadline) + offset;
              assert.ok(Number.isSafeInteger(ms));
              await c.query(
                `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${ms}::bigint'`,
              );
              const outcome = (
                await c.query("SELECT tm.email_proof('confirm',$1,$2,$3,$4,$5,$6) AS result", [
                  SessionHandle.parameter(a),
                  email,
                  digest(code),
                  credential.verifier,
                  randomBytes(16),
                  randomBytes(32),
                ])
              ).rows[0].result;
              assert.equal(outcome, offset ? "confirmed" : "invalid_proof");
              throw new DatabaseError("expected_rollback");
            }),
            /expected_rollback/,
          );
        }
        assert.ok((await state(email)).digest.equals(row.digest));
        assert.ok(await sessions(runtime).lookup(b));
      },
    );
    await t.test(
      "concurrent confirmation rotates credentials, ends every device and never transfers a restricted room",
      async () => {
        const authority = { account: a, pre: null, guest: null, host: null };
        const create = { key: randomUUID() };
        assert.ok("error" in (await instant(runtime, authority, "create", create)).result);
        const restricted = await instant(runtime, authority, "restricted", create);
        assert.ok(restricted.issued && "room" in restricted.result);
        const room = restricted.result.room;
        assert.equal(
          (await post("confirm", { currentPassword, newPassword: currentPassword, code })).outcome,
          "password_unchanged",
        );
        const start = performance.now();
        const pair = await Promise.all([
          post("confirm", { currentPassword, newPassword, code }),
          post("confirm", { currentPassword, newPassword, code }),
        ]);
        t.diagnostic(`two confirmations ms ${(performance.now() - start).toFixed(1)}`);
        assert.equal(pair.filter((r) => r.outcome === "guest").length, 1);
        assert.ok(pair.some((r) => r.status === 401 || r.status === 403));
        assert.equal((await post("confirm", { currentPassword, newPassword, code })).status, 403);
        assert.ok(!(await state(email)));
        assert.ok(!(await login(issuer, email, currentPassword)));
        assert.ok(!(await sessions(runtime).lookup(a)) && !(await sessions(runtime).lookup(b)));
        const fresh = await sign(email, newPassword);
        const old = await instant(
          runtime,
          { ...authority, account: fresh, host: restricted.issued },
          "state",
          { room },
        );
        assert.ok("error" in old.result);
        // Only retire this synthetic closed fixture. The independent quota test
        // that follows needs both of its normal restricted-host slots.
        const retired = await read(
          "DELETE FROM tm.room WHERE public_ref=$1 AND closed_ms IS NOT NULL AND host_role='anonymousHost' RETURNING id",
          [room],
        );
        assert.equal(retired.length, 1);
        const hosted = await instant(runtime, { ...authority, account: fresh }, "create", {
          key: randomUUID(),
        });
        assert.ok("restricted" in hosted.result && hosted.result.restricted === false);
      },
    );
    await t.test(
      "failed guesses exhaust proof, replacement invalidates prior purpose and address",
      async () => {
        await request(x);
        for (let i = 0; i < 5; i++) assert.equal(await confirm(x, secret()), "invalid_proof");
        assert.equal((await state(other)).digest, null);
        assert.equal(await confirm(x, code), "invalid_proof");
        await age(other, 61000);
        await request(x);
        await assert.rejects(
          read("UPDATE tm.email_challenge SET purpose='recovery' WHERE address=$1", [other]),
          /database_23514/,
        );
        await read("UPDATE tm.email_identity SET email=$2 WHERE email=$1", [other, address()]);
        assert.ok(!(await state(other)));
        assert.equal(await confirm(x, code), "invalid_proof");
        const newAddress = (
          await read("SELECT tm.current_email($1) AS who", [SessionHandle.parameter(x)])
        )[0].who.email;
        await read("UPDATE tm.email_identity SET email=$2 WHERE email=$1", [newAddress, other]);
        assert.equal(await confirm(x, code), "invalid_proof");
      },
    );
    await t.test(
      "credential change, account epoch, session expiry, cleanup and restoration boundaries",
      async () => {
        await request(x);
        const expected = code;
        assert.equal(
          await secureAccount(
            issuer,
            x,
            { action: "change-password", currentPassword, newPassword },
            allow,
          ),
          "updated",
        );
        assert.ok(!(await state(other)));
        assert.equal(await confirm(x, expected), "expired");
        const h = await sign(other, newPassword);
        const send = () =>
          verification(
            issuer,
            h,
            { action: "email-request", currentPassword: newPassword },
            inbox,
            allow,
          );
        await send();
        assert.ok(await sessions(runtime).revokeAll(h));
        assert.equal(
          await verification(issuer, h, { action: "email-status" }, inbox, allow),
          "expired",
        );
        const y = await sign(other, newPassword);
        await age(other, 61000);
        const resend = () =>
          verification(
            issuer,
            y,
            { action: "email-request", currentPassword: newPassword },
            inbox,
            allow,
          );
        await resend();
        await read(
          "UPDATE tm.account_session SET issued=issued-1800001,activity=activity-1800001 WHERE digest=sha256($1)",
          [SessionHandle.parameter(y)],
        );
        assert.equal(await confirm(y, code), "expired");
        await age(other, 900000);
        const clean = async () =>
          (await sql(issuer, "SELECT tm.clean_email_challenges() AS n"))[0].n;
        assert.equal(await clean(), 1);
        assert.equal(await clean(), 0);
        const live = await sign(other, newPassword);
        const result = await verification(
          issuer,
          live,
          { action: "email-request", currentPassword: newPassword },
          inbox,
          allow,
        );
        assert.ok(isVerificationState(result) && result.phase === "pending");
        const bytes = (
          await read(
            "SELECT pg_column_size(c) AS bytes FROM tm.email_challenge c WHERE address=$1",
            [other],
          )
        )[0].bytes;
        t.diagnostic(`pending row bytes ${bytes}`);
        assert.equal(issuer.busy, 0);
      },
    );
    await t.test(
      "rotation during delivery cannot reactivate a proof, even on a fresh handle",
      async () => {
        const h = await sign(other, newPassword);
        await age(other, 61000);
        let released = false;
        const result = await verification(
          issuer,
          h,
          { action: "email-request", currentPassword: newPassword },
          {
            async deliver(_, value) {
              code = value;
              released = issuer.busy === 0;
              await sessions(runtime).renew(h);
            },
          },
          allow,
        );
        assert.ok(released);
        assert.equal(result, "expired");
        assert.equal((await state(other)).delivery, "sending");
        const fresh = await sign(other, newPassword);
        assert.equal(
          await verification(
            issuer,
            fresh,
            { action: "email-confirm", currentPassword: newPassword, newPassword: secret(), code },
            inbox,
            allow,
          ),
          "invalid_proof",
        );
        await age(other, 61000);
        const sent = await verification(
          issuer,
          fresh,
          { action: "email-request", currentPassword: newPassword },
          inbox,
          allow,
        );
        assert.ok(isVerificationState(sent) && sent.phase === "pending");
      },
    );
    await t.test(
      "deletion cascades and cleanup retires only sixteen due records per call",
      async () => {
        await assert.rejects(
          owner.transaction(async (c) => {
            const row = (
              await c.query("SELECT account FROM tm.email_challenge WHERE address=$1", [other])
            ).rows[0];
            await c.query("DELETE FROM tm.account WHERE id=$1", [row.account]);
            assert.equal(
              (await c.query("SELECT 1 FROM tm.email_challenge WHERE account=$1", [row.account]))
                .rowCount,
              0,
            );
            const ids = (
              await c.query(
                "INSERT INTO tm.account(id) SELECT gen_random_uuid() FROM generate_series(1,17) RETURNING id",
              )
            ).rows.map((r) => r.id);
            await c.query(
              "INSERT INTO tm.email_identity(account,email) SELECT id,id::text||'@example.invalid' FROM unnest($1::uuid[]) AS id",
              [ids],
            );
            await c.query(
              `INSERT INTO tm.email_challenge(account,address,binding,generation,digest,delivery,issued,deadline,window_start,sends)
          SELECT account,email,sha256(uuid_send(account)),1,NULL,'failed',1,900001,1,1
            FROM tm.email_identity WHERE account=ANY($1::uuid[])`,
              [ids],
            );
            for (const expected of [16, 1, 0])
              assert.equal(
                (await c.query("SELECT tm.clean_email_challenges() AS n")).rows[0].n,
                expected,
              );
            throw new DatabaseError("cleanup_rollback");
          }),
          /cleanup_rollback/,
        );
        assert.equal((await state(other)).delivery, "pending");
      },
    );
    return { email, other };
  } finally {
    await app.close();
    await issuer.close();
  }
}
