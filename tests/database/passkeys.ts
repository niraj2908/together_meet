import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { derive, verify } from "../../apps/api/src/database/accounts.ts";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { Database, type Connection } from "../../apps/api/src/database/pool.ts";
import { SessionHandle, sessions } from "../../apps/api/src/database/sessions.ts";
import { begin, claim, manage } from "../../apps/api/src/database/passkeys.ts";
import { registerPasskey, authenticatePasskey } from "../../apps/api/src/passkeys.ts";
import { recoveryProof } from "../../apps/api/src/recovery.ts";
import { authenticator } from "./authenticator.ts";
import { fixture, issue } from "./lifecycle.ts";
import { sql, contend } from "./fixtures.ts";

const bytes = SessionHandle.parameter;
const digest = (s: string) => createHash("sha256").update(s).digest();
const token = () => randomBytes(32);
const loginQuery = "SELECT tm.passkey_login($1,$2,$3,$4,0,true,false) AS ok";
const actor = async (owner: Database, db: Database, verified = true) => {
  const f = await fixture(owner, db, verified);
  const proof = await verify(db, f.email, f.password);
  assert.ok(proof);
  return { ...f, proof };
};
type Actor = Awaited<ReturnType<typeof actor>>;

export async function passkeyTests(t: TestContext) {
  const owner = new Database("test", "operator"),
    db = new Database("test", "issuer"),
    runtime = new Database("test"),
    migration = new Database("test", "migration");
  const read = (q: string, p: unknown[] = []) => sql(owner, q, p);
  const as = sessions(runtime);
  async function setup(f: Actor, device = authenticator()) {
    const start = await begin(db, f.handle, f.proof);
    assert.ok(start?.userHandle);
    const response = device.registration(start.challenge);
    assert.ok(await registerPasskey(db, f.handle, response));
    // Avoid relying on a real sleep at the valid-after millisecond boundary.
    await read("UPDATE tm.passkey SET created=created-1 WHERE account=$1", [f.id]);
    await read("UPDATE tm.passkey_owner SET valid_after=valid_after-1 WHERE account=$1", [f.id]);
    return { device, user: start.userHandle };
  }
  async function loginStart() {
    const pre = SessionHandle.create();
    const result = await begin(db, pre);
    assert.ok(result && !result.userHandle);
    return { pre, challenge: result.challenge };
  }
  try {
    await t.test(
      "passkey tables and cleanup are restricted, 16-row sweep is repeatable",
      async () => {
        for (const role of [db, runtime])
          for (const q of [
            "SELECT * FROM tm.passkey",
            "SELECT * FROM tm.passkey_attempt",
            "SELECT * FROM tm.passkey_owner",
            "SELECT tm.clean_passkeys()",
            "SELECT tm.finish_assertion(NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
          ])
            await assert.rejects(sql(role, q), /database_42501/);
        for (const fn of [
          "passkey_begin(NULL,NULL,NULL,NULL,NULL)",
          "passkey_claim(NULL,NULL,NULL,NULL,NULL,NULL)",
          "passkey_enroll(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
          "passkey_login(NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
          "passkey_manage(NULL,NULL,NULL)",
        ])
          await assert.rejects(sql(runtime, `SELECT tm.${fn}`), /database_42501/);
        await read(
          "INSERT INTO tm.passkey_attempt(challenge,browser,ceremony,issued) SELECT sha256(uuid_send(gen_random_uuid())),$1,'login',tm.now_ms()-120000 FROM generate_series(1,17)",
          [token()],
        );
        const start = performance.now();
        for (const n of [16, 1, 0])
          assert.equal((await sql(migration, "SELECT tm.clean_passkeys() AS n"))[0].n, n);
        t.diagnostic(`passkey cleanup 17+empty ms ${(performance.now() - start).toFixed(2)}`);
      },
    );

    await t.test(
      "passkey expiry at the exact database millisecond, with a one-ms control",
      async () => {
        const f = await actor(owner, db);
        const opts = await begin(db, f.handle, f.proof);
        assert.ok(opts);
        const hash = digest(opts.challenge);
        const issued = Number(
          (await read("SELECT issued FROM tm.passkey_attempt WHERE challenge=$1", [hash]))[0]
            .issued,
        );
        assert.ok(Number.isSafeInteger(issued));
        for (const age of [119999, 120000]) {
          await assert.rejects(
            owner.transaction(async (c) => {
              await c.query(
                `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${issued + age}::bigint'`,
              );
              const entry = await c.query(
                "SELECT tm.passkey_claim('enroll',$1,$2,$3,NULL,NULL) AS result",
                [hash, bytes(f.handle), token()],
              );
              assert.equal(!!entry.rows[0].result, age === 119999);
              throw new DatabaseError("rollback_trial_clock");
            }),
            /rollback_trial_clock/,
          );
        }
        await claim(db, "enroll", f.handle, opts.challenge, null);
      },
    );
    await t.test(
      "fresh password and verified account required, session binding, expiry, cancellation, single claim",
      async () => {
        const f = await actor(owner, db),
          other = await actor(owner, db, false);
        assert.equal(await begin(db, other.handle, other.proof), null);
        assert.equal(await begin(db, f.handle, token()), null);
        const a = await begin(db, f.handle, f.proof);
        assert.ok(a?.userHandle);
        const hash = digest(a.challenge);
        const stored = await read("SELECT browser FROM tm.passkey_attempt WHERE challenge=$1", [
          hash,
        ]);
        assert.ok(stored[0].browser.equals(createHash("sha256").update(bytes(f.handle)).digest()));
        assert.equal(await claim(db, "login", f.handle, a.challenge, token()), null);
        assert.equal(await claim(db, "enroll", other.handle, a.challenge, token()), null);
        const take = async (c: Connection) =>
          (
            await c.query("SELECT tm.passkey_claim('enroll',$1,$2,$3,NULL,NULL) AS result", [
              hash,
              bytes(f.handle),
              token(),
            ])
          ).rows[0].result;
        const result = await contend(owner, db, take, take);
        assert.ok(result.first);
        assert.equal(result.second, null);
        for (const kind of ["expire", "cancel", "renew"]) {
          const s = await begin(db, f.handle, f.proof);
          assert.ok(s?.userHandle === a.userHandle);
          if (kind === "expire")
            await read(
              "UPDATE tm.passkey_attempt SET issued=tm.now_ms()-120000 WHERE challenge=$1",
              [digest(s.challenge)],
            );
          if (kind === "cancel") await claim(db, "enroll", f.handle, s.challenge, null);
          if (kind === "renew") assert.ok(await as.renew(f.handle));
          assert.equal(
            await registerPasskey(db, f.handle, authenticator().registration(s.challenge)),
            false,
          );
        }
      },
    );

    await t.test(
      "none attestation, signed origin, RP, user presence, verification, credential ID and challenge binding",
      async () => {
        const f = await actor(owner, db),
          device = authenticator();
        const invalid = [
          { origin: "http://127.0.0.1:5219" },
          { origin: "http://localhost:5220" },
          { rp: "other.invalid" },
          { flags: 1 },
          { flags: 4 },
          { crossOrigin: true },
          { type: "other" },
        ];
        for (const changes of [...invalid, { extra: true }]) {
          const s = await begin(db, f.handle, f.proof);
          assert.ok(s);
          assert.equal(
            await registerPasskey(db, f.handle, device.registration(s.challenge, changes)),
            false,
          );
          assert.equal(
            await registerPasskey(db, f.handle, device.registration(s.challenge)),
            false,
          );
        }
        const { user } = await setup(f, device);
        for (const changes of invalid) {
          const { pre, challenge } = await loginStart();
          assert.equal(
            await authenticatePasskey(db, pre, device.assertion(challenge, user, changes)),
            null,
          );
        }
        for (const bad of ["challenge", "signature", "id", "userHandle"] as const) {
          const { pre, challenge } = await loginStart();
          const a = device.assertion(
            bad === "challenge" ? token().toString("base64url") : challenge,
            user,
          );
          a[bad] = bad === "challenge" ? challenge : token().toString("base64url");
          assert.equal(await authenticatePasskey(db, pre, a), null);
          assert.equal(await authenticatePasskey(db, pre, device.assertion(challenge, user)), null);
        }
      },
    );

    await t.test(
      "discoverable login, no fixation, replay, synced zero and strict positive counters, backup eligibility",
      async () => {
        const f = await actor(owner, db);
        const { user, device } = await setup(f);
        for (const [counter, flags, valid] of [
          [0, 13, true],
          [0, 29, true],
          [1, 5, false],
          [1, 13, true],
          [1, 13, false],
          [0, 13, false],
          [2, 29, true],
        ] as const) {
          const { pre, challenge } = await loginStart();
          const a = device.assertion(challenge, user, { flags, counter });
          assert.equal(await authenticatePasskey(db, SessionHandle.create(), a), null);
          const handle = await authenticatePasskey(db, pre, a);
          assert.equal(!!handle, valid);
          assert.equal(await authenticatePasskey(db, pre, a), null);
          if (handle) {
            assert.ok(!bytes(pre).equals(bytes(handle)));
            const session = await as.lookup(handle);
            assert.ok(session?.account === f.id && !session.fresh);
            assert.equal(
              (await read("SELECT FROM tm.device WHERE account_session=$1", [session.device]))
                .length,
              0,
            );
            const rotated = await as.renew(handle);
            assert.ok(rotated && !rotated.info.fresh);
            assert.equal(
              (
                await read(
                  "SELECT via_passkey AND NOT federated AS marked FROM tm.account_session WHERE id=$1",
                  [session.device],
                )
              )[0].marked,
              true,
            );
            assert.ok(await as.logout(rotated.handle));
          }
        }
        const { pre, challenge } = await loginStart();
        const response = device.assertion(challenge, user, { counter: 3 });
        const pair = await Promise.all([
          authenticatePasskey(db, pre, response),
          authenticatePasskey(db, pre, response),
        ]);
        assert.equal(pair.filter(Boolean).length, 1);
        const distinct = await Promise.all([loginStart(), loginStart()]);
        const sameCounter = await Promise.all(
          distinct.map(({ pre, challenge }) =>
            authenticatePasskey(db, pre, device.assertion(challenge, user, { counter: 4 })),
          ),
        );
        assert.equal(sameCounter.filter(Boolean).length, 1);
        const stale = await loginStart();
        await as.revokeAll(f.handle);
        assert.equal(
          await authenticatePasskey(
            db,
            stale.pre,
            device.assertion(stale.challenge, user, { counter: 5 }),
          ),
          null,
        );
      },
    );

    await t.test(
      "account scoped list, unique IDs, five slots, concurrent duplicate registration and removal",
      async () => {
        const f = await actor(owner, db),
          other = await actor(owner, db);
        const { device, user } = await setup(f);
        for (const target of [other, f]) {
          const a = await begin(db, target.handle, target.proof);
          assert.ok(a);
          assert.equal(
            await registerPasskey(db, target.handle, device.registration(a.challenge)),
            false,
          );
        }
        const another = authenticator();
        const starts = await Promise.all([
          begin(db, f.handle, f.proof),
          begin(db, f.handle, f.proof),
        ]);
        const results = await Promise.all(
          starts.map((s) => {
            assert.ok(s);
            return registerPasskey(db, f.handle, another.registration(s.challenge));
          }),
        );
        assert.equal(results.filter(Boolean).length, 1);
        for (let i = 2; i < 5; i++) assert.equal((await setup(f)).user, user);
        assert.equal(await begin(db, f.handle, f.proof), null);
        const list = await manage(db, f.handle);
        assert.ok(list && list.length === 5 && list[0]);
        assert.ok(!JSON.stringify(list).includes(device.id));
        const reference = list[0].reference;
        assert.equal(await manage(db, other.handle, { reference, expected: other.proof }), null);
        assert.equal(await manage(db, f.handle, { reference, expected: token() }), null);
        const { pre, challenge } = await loginStart();
        const sid = await authenticatePasskey(db, pre, device.assertion(challenge, user));
        assert.ok(sid);
        assert.equal((await manage(db, f.handle, { reference, expected: f.proof }))?.length, 4);
        assert.equal(await as.lookup(sid), null);
        assert.equal(await as.lookup(f.handle), null);
        assert.equal((await as.lookup(other.handle))?.account, other.id);
      },
    );

    await t.test(
      "assertion finalization serializes with reset, deletion, rollback and timeout",
      async () => {
        for (const mode of ["recovery", "delete", "rollback", "expire"]) {
          const f = await actor(owner, db);
          const { user, device } = await setup(f);
          const { pre, challenge } = await loginStart(),
            ticket = token(),
            handle = SessionHandle.create();
          const claimed = await claim(db, "login", pre, challenge, ticket, {
            id: Buffer.from(device.id, "base64url"),
            user: Buffer.from(user, "base64url"),
          });
          assert.ok(claimed && !claimed.registration);
          const finish = async (c: Connection) =>
            (await c.query(loginQuery, [digest(challenge), ticket, bytes(pre), bytes(handle)]))
              .rows[0].ok;
          if (mode === "expire") {
            await read(
              "UPDATE tm.passkey_attempt SET issued=tm.now_ms()-120000 WHERE challenge=$1",
              [digest(challenge)],
            );
            assert.equal(await db.transaction(finish), false);
            continue;
          }
          const proof = recoveryProof(f.email, await issue(db, f.email));
          const salt = randomBytes(16),
            replacement = await derive(randomUUID(), salt);
          const invalidate = async (c: Connection) =>
            (mode === "recovery"
              ? await c.query("SELECT tm.password_recovery('confirm',$1,$2,$3,$4,$5) AS ok", [
                  f.email,
                  proof.selector,
                  proof.digest,
                  salt,
                  replacement,
                ])
              : await c.query("SELECT tm.delete_account($1,$2) AS ok", [bytes(f.handle), f.proof])
            ).rows[0].ok;
          const rollback = mode === "rollback";
          const race = await contend(owner, db, invalidate, finish, rollback);
          assert.equal(race.first, rollback ? undefined : true);
          assert.equal(race.second, rollback);
          assert.equal(!!(await as.lookup(handle)), rollback);
          assert.equal(
            (await read("SELECT FROM tm.passkey WHERE account=$1", [f.id])).length,
            rollback ? 1 : 0,
          );
        }
      },
    );

    await t.test("local ceremony processing and storage sample, bounded pools", async () => {
      const f = await actor(owner, db),
        reg: number[] = [],
        login: number[] = [];
      for (let i = 0; i < 5; i++) {
        const device = authenticator();
        const s = await begin(db, f.handle, f.proof);
        assert.ok(s?.userHandle);
        const response = device.registration(s.challenge);
        let time = performance.now();
        assert.ok(await registerPasskey(db, f.handle, response));
        reg.push(performance.now() - time);
        await read("UPDATE tm.passkey SET created=created-1 WHERE account=$1", [f.id]);
        const { pre, challenge } = await loginStart();
        const assertion = device.assertion(challenge, s.userHandle);
        time = performance.now();
        const sid = await authenticatePasskey(db, pre, assertion);
        login.push(performance.now() - time);
        assert.ok(sid);
        await as.logout(sid);
      }
      const storage = await read(
        "SELECT pg_column_size(o) AS owner,pg_column_size(p) AS credential FROM tm.passkey p JOIN tm.passkey_owner o USING(account) WHERE account=$1",
        [f.id],
      );
      t.diagnostic(
        `passkey n=5 ms register ${reg.map((v) => v.toFixed(2))} authenticate ${login.map((v) => v.toFixed(2))} row bytes ${storage[0].owner}/${storage[0].credential}`,
      );
      assert.equal(owner.busy + db.busy + runtime.busy + migration.busy, 0);
    });
  } finally {
    await Promise.all([owner.close(), db.close(), migration.close(), runtime.close()]);
  }
}
