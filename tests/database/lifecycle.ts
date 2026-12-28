import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { createApp } from "../../apps/api/src/app.ts";
import { prefix } from "../../apps/api/src/auth.ts";
import { derive, login, register, secureAccount } from "../../apps/api/src/database/accounts.ts";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { control } from "../../apps/api/src/database/control.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import { Database, type Connection } from "../../apps/api/src/database/pool.ts";
import { recoveryStep } from "../../apps/api/src/database/recovery.ts";
import { SessionHandle, sessions } from "../../apps/api/src/database/sessions.ts";
import { recoveryProof, requestRecovery, resetPassword } from "../../apps/api/src/recovery.ts";
import { contend, sql } from "./fixtures.ts";
import { begin as startPasskey } from "../../apps/api/src/database/passkeys.ts";
import { verify } from "../../apps/api/src/database/accounts.ts";
import { registerPasskey } from "../../apps/api/src/passkeys.ts";
import { authenticator } from "./authenticator.ts";

const address = () => `${randomUUID()}@example.invalid`;
const makeCode = () => randomBytes(48).toString("base64url");
const key = () => ({ key: randomUUID() });
const bytes = SessionHandle.parameter;
export async function fixture(owner: Database, issuer: Database, verified = true) {
  const email = address(),
    password = randomUUID();
  await register(issuer, email, password);
  if (verified)
    await sql(
      owner,
      "UPDATE tm.email_identity SET verified=true,offline_verified=true WHERE email=$1",
      [email],
    );
  const session = await login(issuer, email, password);
  assert.ok(session);
  return { email, password, handle: session.handle, id: session.info.account };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
export async function issue(db: Database, email: string) {
  let code = "";
  await requestRecovery(db, email, {
    async deliver(to, value, _, purpose) {
      if (to === email && purpose === "password-reset") code = value;
    },
  });
  return code;
}
export const erase = (db: Database, f: Fixture, password = f.password) =>
  secureAccount(
    db,
    f.handle,
    { action: "delete-account", confirmation: "delete", currentPassword: password },
    () => true,
  );

// Take the durable snapshot between preparation and these later security events.
export async function restoreCases(owner: Database) {
  const issuer = new Database("test", "issuer");
  try {
    const removed = await fixture(owner, issuer),
      reset = await fixture(owner, issuer);
    const code = await issue(issuer, reset.email);
    assert.equal(code.length, 64);
    const expected = await verify(issuer, reset.email, reset.password);
    assert.ok(expected);
    const attempt = await startPasskey(issuer, reset.handle, expected);
    assert.ok(attempt);
    assert.ok(
      await registerPasskey(issuer, reset.handle, authenticator().registration(attempt.challenge)),
    );
    assert.ok(await startPasskey(issuer, SessionHandle.create()));
    await sql(
      owner,
      "INSERT INTO tm.external_identity VALUES('https://accounts.google.com',$1,$2,tm.now_ms())",
      [randomUUID(), reset.id],
    );
    await sql(
      owner,
      "INSERT INTO tm.external_attempt(state_hash,issuer,browser,issued) VALUES($1,'https://github.com',$2,tm.now_ms())",
      [randomBytes(32), randomBytes(32)],
    );
    return {
      removed: removed.id,
      async mutate() {
        const loginDb = new Database("test", "issuer");
        try {
          assert.equal(await erase(loginDb, removed), "updated");
          assert.equal(await resetPassword(loginDb, reset.email, code, randomUUID()), "updated");
        } finally {
          await loginDb.close();
        }
      },
      async check() {
        const loginDb = new Database("test", "issuer");
        try {
          for (const f of [removed, reset]) assert.ok(!(await login(loginDb, f.email, f.password)));
          assert.equal(
            await resetPassword(loginDb, reset.email, code, randomUUID()),
            "invalid_proof",
          );
          assert.equal((await sql(owner, "SELECT FROM tm.recovery_challenge")).length, 0);
          assert.equal((await sql(owner, "SELECT FROM tm.external_identity")).length, 0);
          assert.equal((await sql(owner, "SELECT FROM tm.external_attempt")).length, 0);
          for (const q of [
            "SELECT FROM tm.passkey",
            "SELECT FROM tm.passkey_attempt",
            "SELECT FROM tm.passkey_owner",
          ])
            assert.equal((await sql(owner, q)).length, 0);
        } finally {
          await loginDb.close();
        }
      },
    };
  } finally {
    await issuer.close();
  }
}

export async function lifecycleTests(t: TestContext) {
  const owner = new Database("test", "operator"),
    db = new Database("test", "issuer"),
    runtime = new Database("test"),
    migration = new Database("test", "migration");
  const read = (query: string, values: unknown[] = []) => sql(owner, query, values);
  const age = (email: string, ms: number) =>
    read(
      "UPDATE tm.recovery_challenge SET issued=issued-$2,deadline=deadline-$2,window_start=window_start-$2 WHERE address=$1",
      [email, ms],
    );
  const row = async (email: string) =>
    (await read("SELECT * FROM tm.recovery_challenge WHERE address=$1 AND NOT staged", [email]))[0];
  const live = async (f: Fixture) => !!(await sessions(runtime).lookup(f.handle));
  const before = performance.now();
  try {
    await t.test("recovery and lifecycle helpers preserve role separation", async () => {
      for (const role of [runtime, db]) {
        for (const query of [
          "SELECT * FROM tm.recovery_challenge",
          "SELECT * FROM tm.account_fence",
          "SELECT tm.clean_one_account()",
          "SELECT tm.clean_recovery()",
          "SELECT tm.erase_account(NULL)",
          "SELECT tm.reconcile_restored_identity()",
        ])
          await assert.rejects(sql(role, query), /database_42501/);
      }
      for (const query of [
        "SELECT tm.delete_account(NULL,NULL)",
        "SELECT tm.password_recovery('request',NULL,NULL,NULL,NULL,NULL)",
      ])
        await assert.rejects(sql(runtime, query), /database_42501/);
    });

    await t.test(
      "signed-out receipts conceal unknown, deleted and unverified addresses, enforce CSRF and limits",
      async () => {
        const verified = await fixture(owner, db),
          pending = await fixture(owner, db, false),
          removed = await fixture(owner, db);
        assert.equal(await erase(db, removed), "updated");
        const codes: string[] = [];
        const api = createApp({
          port: 5189,
          environment: "test",
          offlineDelivery: {
            async deliver(to, value, _, purpose) {
              if (to !== verified.email || purpose !== "password-reset") codes.push("wrong");
              codes.push(value);
            },
          },
        });
        const origin = "http://127.0.0.1:5189";
        const headers = { origin, host: origin.slice(7) };
        try {
          const bootstrap = await api.inject({ url: `${prefix}/session`, headers });
          const csrf = bootstrap.json().csrf;
          const send = async (email: string, token = csrf) => {
            const res = await api.inject({
              method: "POST",
              url: `${prefix}/forgot-password`,
              headers: {
                ...headers,
                cookie: `tm-local-pre=${bootstrap.cookies[0]?.value}`,
                "x-csrf-token": token,
              },
              payload: { email },
            });
            assert.ok(
              !res.body.includes(email) &&
                !res.body.includes(csrf) &&
                !codes.some((s) => res.body.includes(s)),
            );
            assert.equal(res.headers["cache-control"], "no-store");
            return { status: res.statusCode, body: res.json().state };
          };
          assert.equal((await send(verified.email, "")).status, 403);
          for (const email of [
            verified.email,
            pending.email,
            address(),
            removed.email,
            verified.email,
          ]) {
            assert.deepEqual(await send(email), { status: 202, body: "requested" });
          }
          assert.equal((await send(verified.email)).status, 429);
        } finally {
          await api.close();
        }
        assert.equal(codes.length, 1);
        assert.equal(codes[0]?.length, 64);
        assert.ok((await live(verified)) && (await live(pending)));
        assert.equal(await issue(db, pending.email), "");
        assert.equal(await issue(db, removed.email), "");
      },
    );

    await t.test(
      "only acknowledged replacements work, no proof or verifier leakage and no targeted lockout",
      async () => {
        const a = await fixture(owner, db),
          b = await fixture(owner, db);
        const first = await issue(db, a.email);
        assert.equal(first.length, 64);
        assert.equal(await issue(db, a.email), "");
        const original = await row(a.email);
        assert.equal(Number(original.deadline) - Number(original.issued), 900000);
        assert.ok(
          original.digest.equals(recoveryProof(a.email, first).digest) &&
            !JSON.stringify(original).includes(first),
        );
        await age(a.email, 61000);
        let failed = "";
        await requestRecovery(db, a.email, {
          async deliver(_, value) {
            failed = value;
            throw new Error();
          },
        });
        assert.equal(failed.length, 64);
        assert.equal(await resetPassword(db, a.email, failed, randomUUID()), "invalid_proof");
        assert.ok((await row(a.email)).digest.equals(original.digest));
        await age(a.email, 61000);
        const next = await issue(db, a.email);
        assert.ok(next.length === 64 && next !== first);
        await age(a.email, 61000);
        assert.equal(await issue(db, a.email), "");
        assert.equal(await resetPassword(db, a.email, first, randomUUID()), "invalid_proof");
        assert.equal(await resetPassword(db, b.email, next, randomUUID()), "invalid_proof");
        assert.equal(await resetPassword(db, a.email, next, "short"), "password_short");
        assert.equal((await row(a.email)).attempts, 0);
        for (let i = 0; i < 5; i++) {
          const altered = `${next.slice(0, 32)}${makeCode().slice(32)}`;
          assert.equal(await resetPassword(db, a.email, altered, randomUUID()), "invalid_proof");
        }
        assert.equal((await row(a.email)).digest, null);
        assert.equal(await resetPassword(db, a.email, next, randomUUID()), "invalid_proof");
        assert.ok(await login(db, a.email, a.password));
        assert.ok(await live(b));
        await assert.rejects(
          read("UPDATE tm.recovery_challenge SET purpose='verify-email' WHERE account=$1", [a.id]),
          /database_23514/,
        );
      },
    );

    await t.test(
      "deadline equality, transactional rollback, address changes and stale acknowledgments",
      async () => {
        const a = await fixture(owner, db);
        const code = await issue(db, a.email),
          proof = recoveryProof(a.email, code);
        const deadline = Number((await row(a.email)).deadline);
        for (const offset of [-1, 0, 1]) {
          await assert.rejects(
            owner.transaction(async (c) => {
              const at = deadline + offset;
              assert.ok(Number.isSafeInteger(at));
              await c.query(
                `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${at}::bigint'`,
              );
              const result = await c.query(
                "SELECT tm.password_recovery('confirm',$1,$2,$3,$4,$5) AS done",
                [a.email, proof.selector, proof.digest, randomBytes(16), randomBytes(32)],
              );
              assert.equal(result.rows[0].done, offset < 0);
              throw new DatabaseError("clock_rollback");
            }),
            /clock_rollback/,
          );
        }
        assert.ok(await live(a));
        await age(a.email, 61000);
        const pending = recoveryProof(a.email, makeCode());
        assert.ok(await recoveryStep(db, pending, { op: "request" }));
        assert.equal(await resetPassword(db, a.email, code, randomUUID()), "updated");
        assert.ok(!(await recoveryStep(db, pending, { op: "sent" })));
        const another = await issue(db, a.email);
        await read("UPDATE tm.email_identity SET email=$1 WHERE account=$2", [address(), a.id]);
        assert.ok(!(await row(a.email)));
        assert.equal(await resetPassword(db, a.email, another, randomUUID()), "invalid_proof");
      },
    );
    await t.test(
      "account lock serializes reset against reset, sign-in, change and deletion in both orders",
      async () => {
        const waits: number[] = [];
        for (const op of ["confirm", "login", "change", "delete", "rollback"]) {
          for (const resetFirst of op === "confirm" || op === "rollback" ? [true] : [true, false]) {
            const a = await fixture(owner, db);
            const code = await issue(db, a.email),
              p = recoveryProof(a.email, code);
            const old = (
              await read("SELECT verifier FROM tm.password_credential WHERE account=$1", [a.id])
            )[0].verifier;
            const replacement = randomUUID(),
              salt = randomBytes(16),
              verifier = await derive(replacement, salt);
            const confirm = async (c: Connection) =>
              (
                await c.query("SELECT tm.password_recovery('confirm',$1,$2,$3,$4,$5) AS ok", [
                  a.email,
                  p.selector,
                  p.digest,
                  salt,
                  verifier,
                ])
              ).rows[0].ok as boolean;
            const fresh = SessionHandle.create();
            const compete = async (c: Connection) => {
              if (op === "login")
                return (
                  await c.query("SELECT tm.password_session($1,$2,$3) IS NOT NULL AS ok", [
                    a.email,
                    old,
                    bytes(fresh),
                  ])
                ).rows[0].ok;
              if (op === "change")
                return (
                  await c.query(
                    "SELECT tm.secure_action($1,'change-password',NULL,$2,$3,$4)='updated' AS ok",
                    [bytes(a.handle), old, randomBytes(16), randomBytes(32)],
                  )
                ).rows[0].ok;
              if (op === "delete")
                return (
                  await c.query("SELECT tm.delete_account($1,$2) AS ok", [bytes(a.handle), old])
                ).rows[0].ok;
              return confirm(c);
            };
            const result = await contend(
              owner,
              db,
              resetFirst ? confirm : compete,
              resetFirst ? compete : confirm,
              op === "rollback",
            );
            waits.push(result.elapsed);
            if (op !== "rollback") assert.equal(result.first, true);
            assert.equal(result.second, op === "rollback" || (!resetFirst && op === "login"));
            assert.ok(!(await live(a)) && !(await sessions(runtime).lookup(fresh)));
            assert.ok(!(await login(db, a.email, a.password)));
            assert.equal(!!(await login(db, a.email, replacement)), resetFirst || op === "login");
            assert.ok(!(await row(a.email)));
          }
        }
        t.diagnostic(
          `${waits.length} blocked transaction pairs (ms) ${waits.map((ms) => ms.toFixed(1)).join(", ")}`,
        );
      },
    );

    await t.test(
      "reset and deletion revoke room devices without transferring ownership or affecting independent guests",
      async () => {
        const host = await fixture(owner, db),
          member = await fixture(owner, db);
        const caller = (f: Fixture) => ({ account: f.handle, pre: null, guest: null, host: null });
        const roomHost = caller(host);
        const create = (await instant(runtime, roomHost, "create", key())).result;
        assert.ok("room" in create && "version" in create);
        const { room } = create;
        const started = (
          await instant(runtime, roomHost, "start", { room, version: String(create.version) })
        ).result;
        assert.ok("version" in started);
        const link = (
          await instant(runtime, roomHost, "invite", { room, version: String(started.version) })
        ).result;
        assert.ok("reference" in link);
        const guest = { account: null, pre: SessionHandle.create(), guest: null, host: null };
        const admission = await control(runtime, guest, "guest", {
          ...key(),
          locator: link.reference,
          name: "Visitor",
        });
        assert.ok(admission.issued);
        const joined = await instant(runtime, caller(member), "join", {
          ...key(),
          locator: link.reference,
        });
        assert.ok("kind" in joined.result && joined.result.kind === "pending");
        const second = await login(db, member.email, member.password);
        assert.ok(second);
        const code = await issue(db, member.email);
        assert.equal(await resetPassword(db, member.email, code, randomUUID()), "updated");
        assert.equal(await resetPassword(db, member.email, code, randomUUID()), "invalid_proof");
        assert.ok(!(await live(member)) && !(await sessions(runtime).lookup(second.handle)));
        const sync = await control(runtime, { ...guest, guest: admission.issued }, "sync", {
          room,
        });
        assert.ok(
          "kind" in sync.result &&
            sync.result.kind === "snapshot" &&
            sync.result.status === "waiting" &&
            sync.result.role === "guest",
        );
        assert.equal(
          (await read("SELECT state FROM tm.member WHERE account=$1", [member.id]))[0].state,
          "left",
        );
        assert.equal(await erase(db, host, randomUUID()), "invalid_credentials");
        const old = await issue(db, host.email);
        const rollbackProof = (
          await read("SELECT verifier FROM tm.password_credential WHERE account=$1", [host.id])
        )[0].verifier;
        await assert.rejects(
          db.transaction(async (c) => {
            assert.equal(
              (
                await c.query("SELECT tm.delete_account($1,$2) AS ok", [
                  bytes(host.handle),
                  rollbackProof,
                ])
              ).rows[0].ok,
              true,
            );
            throw new DatabaseError("delete_rollback");
          }),
          /delete_rollback/,
        );
        assert.ok((await live(host)) && (await row(host.email)));
        assert.equal(await erase(db, host), "updated");
        assert.ok(!(await live(host)) && !(await login(db, host.email, host.password)));
        assert.equal(await resetPassword(db, host.email, old, randomUUID()), "invalid_proof");
        assert.equal(
          (await read("SELECT state FROM tm.room WHERE public_ref=$1", [room]))[0].state,
          "ended",
        );
        assert.equal(
          (await read("SELECT FROM tm.email_identity WHERE account=$1", [host.id])).length,
          0,
        );
        assert.equal(
          (
            await read("SELECT FROM tm.account_fence WHERE account=$1 AND minimum_epoch IS NULL", [
              host.id,
            ])
          ).length,
          1,
        );
      },
    );

    await t.test(
      "signup cutoff and indexed cleanup enforce time, batch and rollback limits",
      async () => {
        const pending = await fixture(owner, db, false);
        // Login and the next query can land in the same millisecond. Keep
        // both sides of the signup cutoff inside this fixture's observed clock.
        const stamp = (
          await read(
            `UPDATE tm.account_session SET issued=issued-1000,activity=activity-1000,observed=observed-1000
            WHERE account=$1 RETURNING observed+1 AS n`,
            [pending.id],
          )
        )[0].n;
        const at = Number(stamp);
        assert.ok(Number.isSafeInteger(at));
        await read("UPDATE tm.email_identity SET created_ms=$1 WHERE account=$2", [
          at - 86400000,
          pending.id,
        ]);
        const bound = await read(
          `SELECT tm.session_valid(s,account_epoch,$1::bigint-1) AS earlier,
        tm.session_valid(s,account_epoch,$1) AS expired FROM tm.account_session s WHERE digest=sha256($2)`,
          [at, bytes(pending.handle)],
        );
        assert.ok(bound[0].earlier && !bound[0].expired);
        assert.ok(!(await login(db, pending.email, pending.password)) && !(await live(pending)));
        await assert.rejects(
          migration.transaction(async (c) => {
            assert.equal(
              (await c.query("SELECT tm.clean_one_account() AS done")).rows[0].done,
              true,
            );
            throw new DatabaseError("cleanup_rollback");
          }),
          /cleanup_rollback/,
        );
        assert.ok(
          (await read("SELECT FROM tm.email_identity WHERE account=$1", [pending.id])).length,
        );
        assert.ok((await sql(migration, "SELECT tm.clean_one_account() AS done"))[0].done);
        assert.equal(
          (await read("SELECT FROM tm.email_identity WHERE account=$1", [pending.id])).length,
          0,
        );
        const cleanStart = performance.now();
        await read(`INSERT INTO tm.account_fence(account,minimum_epoch,retire_after)
        SELECT gen_random_uuid(),NULL,1 FROM generate_series(1,17)`);
        const clean = async () => (await sql(migration, "SELECT tm.clean_recovery() AS n"))[0].n;
        assert.equal(await clean(), 16);
        assert.equal(await clean(), 1);
        assert.equal(await clean(), 0);
        t.diagnostic(
          `17 fences plus empty retry ms ${(performance.now() - cleanStart).toFixed(1)}`,
        );
      },
    );
    t.diagnostic(`lifecycle tests ms ${(performance.now() - before).toFixed(1)}`);
    assert.equal(owner.busy + db.busy + runtime.busy + migration.busy, 0);
  } finally {
    await Promise.all([owner.close(), db.close(), runtime.close(), migration.close()]);
  }
}
