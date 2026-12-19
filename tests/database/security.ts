import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { derive, login, listSessions } from "../../apps/api/src/database/accounts.ts";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { meetingCommand } from "../../apps/api/src/database/meetings.ts";
import { Database, type Connection } from "../../apps/api/src/database/pool.ts";
import {
  issuePasswordSession,
  issueSession,
  SessionHandle,
  sessions,
} from "../../apps/api/src/database/sessions.ts";
import { contend, reserve, seed, sql } from "./fixtures.ts";

export async function securityTests(t: TestContext, owner: Database, runtime: Database) {
  const issuer = new Database("test", "issuer");
  const api = sessions(runtime);
  const secret = () => randomBytes(24).toString("hex");
  const inspect = (text: string, params: unknown[] = []) => sql(owner, text, params);
  const expire = (id: string) =>
    inspect("UPDATE tm.account_session SET issued=1,activity=1,observed=1 WHERE id=$1", [id]);
  try {
    await t.test(
      "issuer-only operations, bounded ordered list, cleanup rollback and room cutoff",
      async () => {
        for (const query of [
          "SELECT tm.security_list(NULL)",
          "SELECT tm.secure_action(NULL,NULL,NULL,NULL,NULL,NULL)",
          "SELECT tm.clean_one_session()",
        ]) {
          await assert.rejects(sql(runtime, query), /database_42501/);
        }
        await assert.rejects(
          sql(issuer, "SELECT tm.end_selected(NULL,NULL,NULL)"),
          /database_42501/,
        );
        const q = await seed(owner);
        const bound = q.session;
        assert.ok(bound);
        const current = await owner.transaction((c) => issueSession(c, q.account));
        const clean = async (c: Connection) =>
          (await c.query("SELECT tm.clean_one_session() AS retired")).rows[0].retired;
        const drain = async () => {
          for (let i = 0; i < 16; i++) if (!(await issuer.transaction(clean))) return;
          assert.fail("cleanup exceeded fixture bounds");
        };
        await drain();
        await expire(bound.info.device);
        await assert.rejects(
          issuer.transaction(async (c) => {
            if (!(await clean(c))) throw new DatabaseError("no_candidate");
            throw new DatabaseError("rollback_cleanup");
          }),
          /rollback_cleanup/,
        );
        const check = async () =>
          (
            await inspect("SELECT digest IS NULL AS cleared FROM tm.account_session WHERE id=$1", [
              bound.info.device,
            ])
          )[0].cleared;
        assert.equal(await check(), false);
        const idle = await owner.transaction((c) => issueSession(c, q.account));
        await expire(idle.info.device);
        assert.equal(await issuer.transaction(clean), true);
        const pending = await inspect(
          "SELECT 1 FROM tm.account_session WHERE account=$1 AND digest IS NOT NULL AND issued=1",
          [q.account],
        );
        assert.equal(pending.length, 1);
        await drain();
        assert.equal(await check(), true);
        assert.equal(
          (
            await inspect("SELECT 1 FROM tm.invalidation WHERE room=$1 AND reason='revoked'", [
              q.room,
            ])
          ).length,
          1,
        );
        assert.equal((await meetingCommand(runtime, reserve(q))).code, "denied");
        assert.ok(await api.lookup(current.handle));
        assert.equal(await issuer.transaction(clean), false);
        const stale = await owner.transaction((c) => issueSession(c, q.account));
        await inspect("UPDATE tm.account_session SET digest=NULL WHERE id=$1", [stale.info.device]);
        await owner.transaction(async (c) => {
          await c.query("SELECT id FROM tm.account WHERE id=$1 FOR UPDATE", [q.account]);
          assert.equal(await issuer.transaction(clean), false);
        });
        assert.equal(await issuer.transaction(clean), true);
        assert.equal(
          (await inspect("SELECT 1 FROM tm.account_session WHERE id=$1", [stale.info.device]))
            .length,
          0,
        );
      },
    );
    await t.test(
      "password change locks out racing credentials, revokes meeting grants and rolls back atomically",
      async () => {
        const q = await seed(owner);
        const original = q.session;
        assert.ok(original);
        const address = `${randomUUID()}@example.invalid`;
        const salt = randomBytes(16),
          first = secret();
        const verifier = await derive(first, salt);
        await inspect("INSERT INTO tm.email_identity(account,email) VALUES($1,$2)", [
          q.account,
          address,
        ]);
        await inspect(
          "INSERT INTO tm.password_credential(account,profile,salt,verifier) VALUES($1,1,$2,$3)",
          [q.account, salt, verifier],
        );
        const actor = await login(issuer, address, first);
        assert.ok(actor);
        const newPassword = secret(),
          nonce = randomBytes(16);
        const next = await derive(newPassword, nonce);
        const change = async (c: Connection, handle = actor.handle, update = next) => {
          const r = await c.query(
            "SELECT tm.secure_action($1,'change-password',NULL,$2,$3,$4) AS outcome",
            [SessionHandle.parameter(handle), verifier, nonce, update],
          );
          return r.rows[0].outcome;
        };
        const logIn = (c: Connection) => issuePasswordSession(c, address, verifier);
        const rolled = await contend(owner, issuer, (c) => change(c), logIn, true);
        assert.ok(rolled.second && (await api.lookup(original.handle)));
        const racing = await contend(owner, issuer, logIn, (c) => change(c));
        assert.ok(racing.first);
        assert.equal(racing.second, "updated");
        assert.equal(await api.lookup(racing.first.handle), null);
        assert.equal(await api.lookup(original.handle), null);
        assert.equal((await meetingCommand(runtime, reserve(q))).code, "denied");
        assert.equal(
          (
            await inspect("SELECT 1 FROM tm.invalidation WHERE room=$1 AND reason='revoked'", [
              q.room,
            ])
          ).length,
          1,
        );
        const fresh = await login(issuer, address, newPassword);
        assert.ok(fresh);
        // Commit two independent contenders against the same verifier and handle.
        const replace = async (c: Connection, replacement: Buffer) => {
          const r = await c.query(
            "SELECT tm.secure_action($1,'change-password',NULL,$2,$3,$4) AS outcome",
            [SessionHandle.parameter(fresh.handle), next, salt, replacement],
          );
          return r.rows[0].outcome;
        };
        const competing = await contend(
          owner,
          issuer,
          (c) => replace(c, verifier),
          (c) => replace(c, randomBytes(32)),
        );
        assert.equal(competing.first, "updated");
        assert.equal(competing.second, "expired");
        const again = await login(issuer, address, first);
        assert.ok(again);
        const rejected = await contend(owner, issuer, (c) => change(c, again.handle), logIn);
        assert.equal(rejected.first, "updated");
        assert.equal(rejected.second, null);
        const survivor = await login(issuer, address, newPassword);
        assert.ok(survivor);
        await owner.transaction(async (c) => {
          for (let i = 0; i < 51; i++) await issueSession(c, q.account);
        });
        const list = await listSessions(issuer, survivor.handle);
        assert.ok(list?.truncated && list.sessions[0]?.current);
        assert.equal(list.sessions.length, 50);
        assert.deepEqual(list, await listSessions(issuer, survivor.handle));
        assert.equal(issuer.busy, 0);
      },
    );
  } finally {
    await issuer.close();
  }
}
