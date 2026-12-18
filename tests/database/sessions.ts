import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { execute, meetingCommand } from "../../apps/api/src/database/meetings.ts";
import type { Database } from "../../apps/api/src/database/pool.ts";
import {
  SessionHandle,
  issueSession,
  invalidateOn,
  renewOn,
  sessions,
} from "../../apps/api/src/database/sessions.ts";
import { bindCoHost, contend, context, count, reserve, seed, sql } from "./fixtures.ts";

export async function sessionTests(t: TestContext, owner: Database, app: Database) {
  const api = sessions(app);
  const inspect = (query: string, args: unknown[] = []) => sql(owner, query, args);
  const issue = (id: string) => owner.transaction((c) => issueSession(c, id));
  async function create() {
    const id = randomUUID();
    await inspect("INSERT INTO tm.account(id) VALUES($1)", [id]);
    return issue(id);
  }

  await t.test("issuer isolation, protected storage, rotation, pool reuse and logout", async () => {
    const { handle, info } = await create();
    await assert.rejects(
      app.transaction((c) => issueSession(c, info.account)),
      /database_42501/,
    );
    for (const statement of [
      "SELECT * FROM tm.account_session",
      "UPDATE tm.account_session SET digest=NULL",
      "SELECT tm.end_sessions(gen_random_uuid(),NULL)",
      "SELECT tm.apply_command(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
    ])
      await assert.rejects(sql(app, statement), /database_42501/);
    const [{ digest, stored }] = await inspect(
      "SELECT digest,to_jsonb(s)::text AS stored FROM tm.account_session s WHERE id=$1",
      [info.device],
    );
    const raw = SessionHandle.parameter(handle);
    assert.ok(digest.equals(createHash("sha256").update(raw).digest()));
    assert.ok(!stored.includes(raw.toString("hex")) && !stored.includes(raw.toString("base64url")));
    const stolenDigest = SessionHandle.parse(digest.toString("base64url"));
    assert.ok(stolenDigest);
    assert.equal(await api.lookup(stolenDigest), null);
    assert.equal(await api.lookup(SessionHandle.create()), null);
    assert.deepEqual(await api.lookup(handle), info);
    const [{ pid }] = await sql(app, "SELECT pg_backend_pid() AS pid");
    const other = await create();
    assert.deepEqual(await api.lookup(other.handle), other.info);
    assert.equal(await api.revokeDevice(handle, other.info.device), false);
    assert.deepEqual(await api.lookup(other.handle), other.info);
    assert.equal((await sql(app, "SELECT pg_backend_pid() AS pid"))[0].pid, pid);
    const rotated = await api.renew(handle);
    assert.ok(rotated);
    assert.equal(rotated.info.device, info.device);
    assert.equal(rotated.info.absolute, info.absolute);
    assert.equal(await api.lookup(handle), null);
    assert.equal(await api.renew(handle), null);
    assert.equal(await api.logout(handle), false);
    assert.deepEqual(await api.lookup(rotated.handle), rotated.info);
    assert.equal(await api.logout(rotated.handle), true);
    assert.equal(await api.logout(rotated.handle), false);
    assert.equal(await api.lookup(rotated.handle), null);
    assert.equal(
      (await inspect("SELECT 1 FROM tm.account_session WHERE id=$1", [info.device])).length,
      0,
    );
  });

  await t.test(
    "exact idle, absolute and sensitive deadlines, no sliding on lookup or renewed proof",
    async () => {
      const { handle, info } = await create();
      assert.equal(info.absolute - info.expires, 41400000);
      // Invoke the same internal SQL predicates on controlled instants. Runtime
      // callers have neither a time parameter nor permission to use these helpers.
      const boundary = async () =>
        (
          await inspect(
            `SELECT
      tm.session_valid(s,s.account_epoch,tm.session_until(s)-1) AS before,
      tm.session_valid(s,s.account_epoch,tm.session_until(s)) AS at_limit,
      tm.session_valid(s,s.account_epoch+1,tm.session_until(s)-1) AS old_epoch,
      tm.session_view(s,s.issued+299999)->'fresh' AS recent,
      tm.session_view(s,s.issued+300000)->'fresh' AS at_five
      FROM tm.account_session s WHERE id=$1`,
            [info.device],
          )
        )[0];
      const expected = {
        before: true,
        at_limit: false,
        old_epoch: false,
        recent: true,
        at_five: false,
      };
      assert.deepEqual(await boundary(), expected);
      await inspect("UPDATE tm.account_session SET issued=observed-43100000 WHERE id=$1", [
        info.device,
      ]);
      assert.deepEqual(await boundary(), expected);
      const old = await api.lookup(handle);
      assert.ok(old && !old.fresh);
      const rotated = await api.renew(handle);
      assert.ok(rotated);
      assert.equal(rotated.info.expires, old.absolute);
      assert.equal(rotated.info.fresh, false);
      const another = await issue(info.account);
      assert.equal(await api.revokeDevice(rotated.handle, another.info.device), false);
      await inspect(
        `UPDATE tm.account_session SET issued=tm.now_ms()-43200001,
      observed=tm.now_ms()-1000,activity=tm.now_ms()-2000 WHERE id=$1`,
        [info.device],
      );
      assert.equal(await api.lookup(rotated.handle), null);
      await inspect(
        `UPDATE tm.account_session SET issued=observed-1900000,
      activity=observed-1800000 WHERE id=$1`,
        [another.info.device],
      );
      assert.equal(await api.renew(another.handle), null);
      assert.equal(await api.lookup(another.handle), null);
    },
  );

  await t.test(
    "failed rotation and failed revocation roll back with their room changes",
    async () => {
      const q = await seed(owner);
      assert.ok(q.session);
      const { handle, info } = q.session;
      await assert.rejects(
        app.transaction(async (c) => {
          if (!(await renewOn(c, handle))) throw new DatabaseError("unexpected_denial");
          throw new DatabaseError("rollback_rotation");
        }),
        /rollback_rotation/,
      );
      await assert.rejects(
        app.transaction(async (c) => {
          if (!(await invalidateOn(c, handle, "logout")))
            throw new DatabaseError("unexpected_denial");
          throw new DatabaseError("rollback_logout");
        }),
        /rollback_logout/,
      );
      assert.deepEqual(await api.lookup(handle), info);
      assert.equal((await meetingCommand(app, reserve(q))).code, "reserved");
      assert.equal(await count(owner, q), 2);
    },
  );

  await t.test(
    "only an explicitly bound current session can exercise registered authority",
    async () => {
      const q = await seed(owner);
      assert.ok(q.session);
      const { handle, info } = q.session;
      const sibling = await issue(info.account);
      const foreign = await create();
      const cmd = reserve(q);
      const legacy = reserve({ ...q, session: null });
      const run = meetingCommand.bind(null, app);
      for (const session of [sibling.handle, foreign.handle])
        assert.equal((await run({ ...cmd, session })).code, "denied");
      assert.equal((await run(legacy)).code, "denied");
      await assert.rejects(
        inspect("UPDATE tm.device SET account_session=$1 WHERE room=$2 AND id=$3", [
          foreign.info.device,
          q.room,
          q.host.device,
        ]),
        /database_23514/,
      );
      const hold = await run(cmd);
      assert.equal(hold.code, "reserved");
      const next = await api.renew(handle);
      assert.ok(next);
      assert.equal((await run(cmd)).code, "denied");
      assert.deepEqual(await run({ ...cmd, session: next.handle }), hold);
      assert.equal(await api.revokeDevice(sibling.handle, info.device), true);
      assert.equal(await api.lookup(next.handle), null);
      assert.deepEqual(await api.lookup(sibling.handle), sibling.info);
      assert.equal((await run({ ...cmd, session: next.handle })).code, "denied");
      assert.equal((await run(legacy)).code, "denied");
      assert.notEqual(
        (await run({ ...context(q, q.a), action: "redeem", reference: hold.ticket })).code,
        "ok",
      );
      assert.equal(await count(owner, q), 0);
      assert.equal(
        (await inspect("SELECT digest FROM tm.account_session WHERE id=$1", [info.device]))[0]
          .digest,
        null,
      );
      assert.deepEqual(
        await inspect("SELECT revoked,epoch FROM tm.device WHERE room=$1 AND id=$2", [
          q.room,
          q.host.device,
        ]),
        [{ revoked: true, epoch: 2 }],
      );
      assert.equal(
        (
          await inspect("SELECT 1 FROM tm.invalidation WHERE room=$1 AND reason='revoked'", [
            q.room,
          ])
        ).length,
        1,
      );
    },
  );

  await t.test(
    "revoking a co-host cancels its pending grant without removing the owner",
    async () => {
      const room = await seed(owner);
      const coHost = await bindCoHost(owner, room);
      const command = { ...reserve(room), session: coHost.handle };
      const pair = await contend(
        owner,
        app,
        (c) => execute(c, command),
        (c) => invalidateOn(c, coHost.handle, "logout"),
      );
      assert.ok(pair.first?.code === "reserved" && pair.second);
      assert.equal((await meetingCommand(app, command)).code, "denied");
      assert.notEqual(
        (
          await meetingCommand(app, {
            ...context(room, room.a),
            action: "redeem",
            reference: pair.first.ticket,
          })
        ).code,
        "ok",
      );
      assert.equal(await count(owner, room), 1);
      assert.equal((await meetingCommand(app, { ...context(room), action: "sweep" })).code, "ok");
    },
  );

  await t.test("account revocation and concurrent rotation serialize in either order", async () => {
    for (const first of ["renew", "revoke"]) {
      const q = await seed(owner);
      assert.ok(q.session);
      const { handle, info } = q.session;
      const sibling = await issue(info.account);
      if (first === "renew") {
        const pair = await contend(
          owner,
          app,
          (c) => renewOn(c, handle),
          (c) => invalidateOn(c, sibling.handle, "revoke_all"),
        );
        assert.ok(pair.first && pair.second);
        assert.equal(await api.lookup(pair.first.handle), null);
      } else {
        const pair = await contend(
          owner,
          app,
          (c) => invalidateOn(c, sibling.handle, "revoke_all"),
          (c) => renewOn(c, handle),
        );
        assert.equal(pair.first, true);
        assert.equal(pair.second, null);
      }
      assert.equal(await api.lookup(handle), null);
      assert.equal(await api.lookup(sibling.handle), null);
      assert.equal((await meetingCommand(app, reserve(q))).code, "denied");
      assert.equal(await count(owner, q), 0);
      const fresh = await issue(info.account);
      assert.ok(await api.lookup(fresh.handle));
      assert.equal(
        (await meetingCommand(app, { ...reserve(q), session: fresh.handle })).code,
        "denied",
      );
    }
  });

  await t.test(
    "renewal replay, in-flight logout and room command cannot escape invalidation",
    async () => {
      const { handle } = await create();
      const racing = await contend(
        owner,
        app,
        (c) => renewOn(c, handle),
        (c) => renewOn(c, handle),
      );
      assert.ok(racing.first);
      assert.equal(racing.second, null);
      const next = racing.first.handle;
      const logout = await contend(
        owner,
        app,
        (c) => renewOn(c, next),
        (c) => invalidateOn(c, next, "logout"),
      );
      assert.ok(logout.first && logout.second);
      assert.equal(await api.lookup(logout.first.handle), null);
      const q = await seed(owner);
      assert.ok(q.session);
      const session = q.session.handle;
      const revoked = await contend(
        owner,
        app,
        (c) => invalidateOn(c, session, "logout"),
        (c) => execute(c, reserve(q)),
      );
      assert.equal(revoked.first, true);
      assert.equal(revoked.second.code, "denied");
      assert.equal(app.busy, 0);
    },
  );
}
