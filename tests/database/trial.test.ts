import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync } from "node:fs";
import test from "node:test";
import { DatabaseError, directory } from "../../apps/api/src/database/config.ts";
import { type Command, execute, meetingCommand } from "../../apps/api/src/database/meetings.ts";
import { fingerprint, migrate, migrations } from "../../apps/api/src/database/migrations.ts";
import { Database } from "../../apps/api/src/database/pool.ts";
import { issueSession, sessions } from "../../apps/api/src/database/sessions.ts";
import { capacityEligibility, meetingDuration } from "../../apps/api/src/domain/meeting-policy.ts";
import { postgresTool, start, status, stop } from "../../tools/cluster.ts";
import {
  bindCoHost,
  blocked,
  context,
  count,
  reserve,
  reset,
  seed,
  sql,
  type Room,
} from "./fixtures.ts";
import { sessionTests } from "./sessions.ts";
import { authenticationTests, offlineAuth } from "./auth.ts";
import { control } from "../../apps/api/src/database/control.ts";
import { controlTests } from "./control.ts";
import { breakoutTests } from "./breakouts.ts";
import { continuityTests } from "./continuity.ts";
import { plannerTests } from "./planner.ts";
import { instantTests } from "./instant.ts";
import { lifecycleTests, restoreCases } from "./lifecycle.ts";
import { externalTests } from "./external.ts";
import { passkeyTests } from "./passkeys.ts";
import { transferTests } from "./transfer.ts";
import { verificationTests } from "./verification.ts";
import { securityTests } from "./security.ts";
import { dbSpace } from "../../tools/resources.ts";

test("isolated PostgreSQL persistence trial", { timeout: 90000 }, async (t) => {
  assert.equal(
    process.env.TM_DB_TEST === "isolated",
    true,
    "Set TM_DB_TEST=isolated and run db:up test first",
  );
  dbSpace("db-test", directory("test"));
  await status("test");
  const path = `${directory("test")}/trial.lock`;
  const lock = openSync(path, "wx", 0o600);
  const owner = new Database("test", "operator");
  const migrator = new Database("test", "migration");
  const app = new Database("test");
  const run = (command: Command) => meetingCommand(app, command);
  const inspect = (text: string, values: unknown[] = []) => sql(owner, text, values);
  const close = async () => {
    await Promise.all([owner.close(), migrator.close(), app.close()]);
  };
  t.after(async () => {
    await close();
    closeSync(lock);
    unlinkSync(path);
  });

  await t.test(
    "empty, failed, interrupted, concurrent, repeated, checksum, drift and clean rebuild",
    async () => {
      await reset(owner);
      await assert.rejects(migrate(migrator, true), /pending_migrations/);
      await assert.rejects(
        migrate(migrator, false, [
          { name: "0001_forbidden.sql", sql: "CREATE INDEX CONCURRENTLY forbidden ON tm.room(id)" },
        ]),
        /unsupported_migration/,
      );
      const bad = {
        name: `${String(migrations().length + 1).padStart(4, "0")}_bad.sql`,
        sql: "CREATE TABLE tm.partial(id integer)\n-- next\nCREATE TABLE tm.broken(",
      };
      await assert.rejects(migrate(migrator, false, [...migrations(), bad]), /database_42601/);
      assert.deepEqual(await inspect("SELECT * FROM history.versions"), []);
      assert.equal((await inspect("SELECT to_regclass('tm.room') AS room"))[0].room, null);
      await assert.rejects(
        migrator.transaction(async (c) => {
          const pid = (await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
          await c.query("CREATE TABLE tm.interrupted(i int)");
          await inspect("SELECT pg_terminate_backend($1,1000)", [pid]);
          await c.query("SELECT 1");
        }),
        /database_|commit_unknown/,
      );
      assert.equal((await inspect("SELECT to_regclass('tm.interrupted') AS id"))[0].id, null);
      const before = performance.now();
      const total = migrations().length;
      assert.deepEqual(await Promise.all([migrate(migrator), migrate(migrator)]), [total, total]);
      t.diagnostic(`concurrent migrations ms ${(performance.now() - before).toFixed(2)}`);
      await migrate(migrator);
      const first = await migrator.transaction(fingerprint);
      const modified = migrations();
      const original = modified[0];
      assert.ok(original);
      original.sql += "\n-- changed";
      await assert.rejects(migrate(migrator, false, modified), /migration_checksum/);
      await assert.rejects(migrate(migrator, false, migrations().slice(0, 1)), /migration_history/);
      await inspect("CREATE TABLE tm.drift(i int)");
      await assert.rejects(migrate(migrator, true), /schema_drift/);
      await reset(owner);
      await migrate(migrator, false, migrations().slice(0, 2));
      const old = await seed(owner, 1, 2400000, true);
      await migrate(migrator);
      assert.equal(await migrator.transaction(fingerprint), first);
      assert.equal((await run(reserve(old))).code, "denied");
      old.session = await owner.transaction(async (c) => {
        const current = await issueSession(c, old.account);
        await c.query("UPDATE tm.device SET account_session=$1 WHERE room=$2 AND id=$3", [
          current.info.device,
          old.room,
          old.host.device,
        ]);
        return current;
      });
      assert.equal((await run(reserve(old))).code, "stale");
      assert.equal(await count(owner, old), 1);
      await reset(owner);
      await migrate(migrator);
      assert.equal(await migrator.transaction(fingerprint), first);
    },
  );

  await t.test(
    "runtime privilege denials, input validation, retries, lost and reused clients",
    async () => {
      for (const text of [
        "CREATE TABLE tm.unauthorized(id int)",
        "ALTER TABLE tm.room ADD COLUMN x int",
        "UPDATE tm.room SET started=0",
        "SELECT * FROM tm.account",
        "DELETE FROM tm.removal",
        "INSERT INTO history.versions VALUES ('bad','bad','bad')",
        "SET ROLE tm_migration",
        "SELECT tm.sweep(gen_random_uuid(),0)",
        "ALTER ROLE tm_runtime SUPERUSER",
      ])
        await assert.rejects(sql(app, text), /database_42501/);
      const role = await sql(
        app,
        "SELECT rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user",
      );
      assert.deepEqual(role, [{ rolsuper: false, rolbypassrls: false, rolcreaterole: false }]);
      const [{ pid }] = await sql(
        app,
        "SELECT pg_backend_pid() AS pid,set_config('tm.context','private',false)",
      );
      assert.deepEqual(
        await sql(
          app,
          "SELECT pg_backend_pid() AS pid,coalesce(current_setting('tm.context',true),'') AS value",
        ),
        [{ pid, value: "" }],
      );
      for (const code of ["40001", "40P01"]) {
        let attempts = 0;
        await app.transaction(async (c) => {
          if (++attempts < 3)
            await c.query(`DO $$ BEGIN RAISE EXCEPTION 'retry' USING ERRCODE='${code}'; END $$`);
        }, true);
        assert.equal(attempts, 3);
      }
      let limit = 0;
      await assert.rejects(
        app.transaction(async (c) => {
          limit++;
          await c.query("DO $$ BEGIN RAISE EXCEPTION 'stop' USING ERRCODE='40001'; END $$");
        }, true),
        /database_40001/,
      );
      assert.equal(limit, 3);
      const q = await seed(owner);
      const cmd = reserve(q);
      await app.transaction(async (c) => {
        await execute(c, { ...context(q), action: "sweep" });
        await assert.rejects(
          app.transaction(async (waiter) => {
            await waiter.query("SET LOCAL lock_timeout='40ms'");
            return execute(waiter, cmd);
          }, true),
          /database_55P03/,
        );
      });
      for (const change of [
        { room: "bad" },
        { epoch: 0 },
        { revision: NaN },
        { role: "host" },
        { action: "unknown" },
      ])
        assert.throws(() => run(Object.assign({}, cmd, change)), /invalid_command/);
      assert.throws(() => run({ ...cmd, device: q.a.device }), /invalid_command/);
      assert.throws(() => run({ ...cmd, epoch: 2 }), /invalid_command/);
      assert.equal(
        (await run({ ...reserve({ ...q, session: null }), device: q.a.device })).code,
        "denied",
      );
      assert.equal((await run({ ...reserve({ ...q, session: null }), epoch: 2 })).code, "denied");
      assert.equal((await run({ ...cmd, room: (await seed(owner)).room })).code, "denied");
      await inspect("UPDATE tm.room SET observed=tm.now_ms()+60000 WHERE id=$1", [q.room]);
      assert.equal((await run(cmd)).code, "clock_error");
      assert.equal(await count(owner, q), 1);
      await assert.rejects(
        inspect("UPDATE tm.room SET started=started+1 WHERE id=$1", [q.room]),
        /database_23514/,
      );
      await assert.rejects(
        inspect("UPDATE tm.member SET invite=$1 WHERE room=$2 AND person=$3", [
          q.b.invite,
          q.room,
          q.a.id,
        ]),
        /database_23503/,
      );
      await assert.rejects(
        inspect("DELETE FROM tm.member WHERE room=$1 AND person=$2", [q.room, q.host.id]),
        /database_23503/,
      );
    },
  );

  await sessionTests(t, owner, app);
  await authenticationTests(t, owner, app);
  await securityTests(t, owner, app);
  assert.equal(
    (await inspect("SELECT 1 FROM tm.email_identity JOIN tm.password_credential USING(account)"))
      .length,
    3,
  );
  const evidence = await verificationTests(t, owner, app);
  await instantTests(t, owner, app);
  await controlTests(t, owner, app);

  await t.test("A and B · last seat both orders and duplicate principal", async () => {
    const times: number[] = [];
    for (let i = 0; i < 12; i++) {
      const q = await seed(owner, 99);
      assert.equal(capacityEligibility(await count(owner, q)), "ok");
      const a = reserve(q, i % 2 ? q.b : q.a),
        b = reserve(q, i % 2 ? q.a : q.b);
      const race = await blocked(owner, app, (c) => execute(c, a), b);
      assert.equal(race.first?.code, "reserved");
      assert.equal(race.second.code, "capacity_full");
      assert.equal(race.second.code, capacityEligibility(await count(owner, q)));
      assert.equal(await count(owner, q), 100);
      assert.equal(app.busy, 0);
      times.push(race.elapsed);
    }
    t.diagnostic(
      "A · 12 observed waits, alternating winners, barrier through commit ms " +
        times.map((n) => n.toFixed(2)).join(", "),
    );
    for (let i = 0; i < 4; i++) {
      const q = await seed(owner);
      const a = reserve(q);
      const race = await blocked(owner, app, (c) => execute(c, a), i % 2 ? a : reserve(q));
      assert.equal(race.first?.code, "reserved");
      assert.deepEqual(race.second, race.first);
      assert.equal(await count(owner, q), 2);
      assert.equal((await run({ ...reserve(q, q.b), request: a.request })).code, "key_conflict");
    }
  });

  await t.test("C and D · rollback and post-lock clock", async () => {
    for (let i = 0; i < 3; i++) {
      const q = await seed(owner, 99);
      const result = await blocked(
        owner,
        app,
        (c) => execute(c, reserve(q)),
        reserve(q, q.b),
        true,
      );
      assert.equal(result.second.code, "reserved");
      assert.equal(await count(owner, q), 100);
      assert.equal(
        (await inspect("SELECT count(*)::int AS n FROM tm.operation WHERE room=$1", [q.room]))[0].n,
        1,
      );
    }
    const q = await seed(owner, 1, 450);
    const started = Number(
      (await inspect("SELECT started FROM tm.room WHERE id=$1", [q.room]))[0].started,
    );
    assert.equal(meetingDuration(started, q.deadline - 1), "ok");
    assert.equal(meetingDuration(started, q.deadline), "meeting_expired");
    const race = await blocked(
      owner,
      app,
      (c) => execute(c, { ...context(q), action: "sweep" }),
      reserve(q),
      false,
      q.deadline,
    );
    assert.equal(race.second.code, "closed");
    assert.equal(await count(owner, q), 0);
    t.diagnostic(`D · waited through deadline ms ${race.elapsed.toFixed(2)}`);
    await assert.rejects(
      inspect("UPDATE tm.room SET state='active' WHERE id=$1", [q.room]),
      /database_23514/,
    );
  });

  async function hold(q: Room) {
    const result = await run(reserve(q));
    assert.equal(result.code, "reserved");
    return result.ticket;
  }
  async function connect(q: Room) {
    const ticket = await hold(q);
    for (const action of ["redeem", "connect"] as const)
      assert.equal((await run({ ...context(q, q.a), action, reference: ticket })).code, "ok");
  }
  await t.test("E, F and G · lock, removal and invite revocation serialize both ways", async () => {
    for (const reverse of [false, true]) {
      async function race(a: Command, b: Command) {
        return blocked(owner, app, (c) => execute(c, reverse ? b : a), reverse ? a : b);
      }
      const q = await seed(owner);
      const locked = await race({ ...context(q), action: "lock" }, reserve(q));
      assert.equal(locked.first?.code, reverse ? "reserved" : "ok");
      assert.equal(locked.second.code, reverse ? "ok" : "locked");
      assert.equal(await count(owner, q), 1);
      const m = await seed(owner);
      await connect(m);
      assert.equal((await run({ ...context(m, m.a, m.a, 2), action: "disconnect" })).code, "ok");
      const resume = { ...context(m, m.a, m.a, 3), action: "resume" } as const;
      const removal = { ...context(m, m.host, m.a, 3), action: "remove" } as const;
      const removed = await race(removal, resume);
      assert.equal(removed.first?.code, "ok");
      assert.equal(removed.second.code, reverse ? "stale" : "denied");
      if (reverse) assert.equal((await run({ ...removal, revision: 4 })).code, "ok");
      assert.equal((await run(resume)).code, "denied");
      assert.equal(await count(owner, m), 1);
      const n = await seed(owner);
      const ticket = await hold(n);
      const redeem = { ...context(n, n.a), action: "redeem", reference: ticket } as const;
      const revoked = await race(
        { ...context(n, n.host, n.a), action: "revoke_invite", reference: n.a.invite },
        redeem,
      );
      assert.equal(revoked.first?.code, "ok");
      assert.equal(revoked.second.code, reverse ? "ok" : "stale");
      assert.notEqual((await run({ ...redeem, action: "connect" })).code, "ok");
      assert.equal(await count(owner, n), 1);
    }
  });

  await t.test("H · expired reservation, cleanup rollback, no revival, deadline caps", async () => {
    const q = await seed(owner, 99);
    const a = reserve(q);
    const held = await run(a);
    assert.equal(held.code, "reserved");
    await inspect("UPDATE tm.member SET until_ms=tm.now_ms() WHERE room=$1 AND person=$2", [
      q.room,
      q.a.id,
    ]);
    const sweep = { ...context(q), action: "sweep" } as const;
    await assert.rejects(
      app.transaction(async (c) => {
        await execute(c, sweep);
        throw new DatabaseError("rollback_cleanup");
      }),
      /rollback_cleanup/,
    );
    assert.equal(
      (
        await inspect("SELECT state FROM tm.member WHERE room=$1 AND person=$2", [q.room, q.a.id])
      )[0].state,
      "approved",
    );
    for (let i = 0; i < 2; i++) assert.equal((await run(sweep)).code, "ok");
    assert.equal((await run(a)).code, "stale");
    assert.equal((await run(reserve(q, q.b))).code, "reserved");
    assert.equal(await count(owner, q), 100);
    const short = await seed(owner, 1, 9000);
    const res = await run(reserve(short));
    assert.equal(res.code, "reserved");
    assert.equal(res.until, short.deadline);
  });

  await t.test("commit rejects a grant that expires after the write", async () => {
    const q = await seed(owner);
    await inspect("UPDATE tm.invite SET expires=tm.now_ms()+350 WHERE room=$1 AND id=$2", [
      q.room,
      q.a.invite,
    ]);
    await assert.rejects(
      app.transaction(async (c) => {
        const result = await execute(c, reserve(q));
        if (result.code !== "reserved") throw new DatabaseError("fixture_expired_early");
        await c.query("SELECT pg_sleep(0.4)");
      }),
      /database_TM001/,
    );
    assert.equal((await inspect("SELECT * FROM tm.operation WHERE room=$1", [q.room])).length, 0);
  });

  await t.test(
    "maintenance purges expired and removed guests without dropping the block",
    async () => {
      const q = await seed(owner);
      await inspect("UPDATE tm.member SET waiting_until=tm.now_ms() WHERE room=$1 AND person=$2", [
        q.room,
        q.b.id,
      ]);
      assert.equal((await run(reserve(q, q.b))).code, "stale");
      assert.equal((await run({ ...context(q, q.host, q.a), action: "remove" })).code, "ok");
      const retire = "SELECT tm.retire($1)";
      await assert.rejects(sql(app, retire, [q.room]), /database_42501/);
      await assert.rejects(
        migrator.transaction(async (c) => {
          await c.query(retire, [q.room]);
          throw new DatabaseError("cleanup_interrupted");
        }),
        /cleanup_interrupted/,
      );
      const sizes = async () =>
        (
          await inspect(
            `SELECT
      (SELECT count(*)::int FROM tm.member WHERE room=$1) AS members,
      (SELECT count(*)::int FROM tm.device WHERE room=$1) AS devices,
      (SELECT count(*)::int FROM tm.invite WHERE room=$1) AS invites,
      (SELECT count(*)::int FROM tm.removal WHERE room=$1) AS blocks`,
            [q.room],
          )
        )[0];
      assert.deepEqual(await sizes(), { members: 3, devices: 3, invites: 2, blocks: 1 });
      for (let i = 0; i < 2; i++) await sql(migrator, retire, [q.room]);
      assert.deepEqual(await sizes(), { members: 1, devices: 1, invites: 0, blocks: 1 });
      assert.equal((await run(reserve(q))).code, "denied");
    },
  );

  await t.test("host absence, locked reconnect, attach and grace bounds", async () => {
    const q = await seed(owner);
    const windows = async (person: string) =>
      Number(
        (
          await inspect(
            "SELECT until_ms-observed AS ms FROM tm.member JOIN tm.room ON room=id WHERE room=$1 AND person=$2",
            [q.room, person],
          )
        )[0].ms,
      );
    await inspect("UPDATE tm.invite SET expires=tm.now_ms() WHERE room=$1 AND id=$2", [
      q.room,
      q.b.invite,
    ]);
    assert.equal((await run(reserve(q, q.b))).code, "ineligible");
    const ticket = await hold(q);
    assert.equal(await windows(q.a.id), 30000);
    assert.equal(
      (await run({ ...context(q, q.a), action: "redeem", reference: ticket })).code,
      "ok",
    );
    assert.equal(await windows(q.a.id), 15000);
    assert.equal(
      (await run({ ...context(q, q.a), action: "connect", reference: ticket })).code,
      "ok",
    );
    assert.equal((await run({ ...context(q), action: "lock" })).code, "ok");
    assert.equal((await run({ ...context(q, q.a, q.a, 2), action: "disconnect" })).code, "ok");
    assert.equal(await windows(q.a.id), 60000);
    assert.equal((await run({ ...context(q, q.a, q.a, 3), action: "resume" })).code, "ok");
    const room = await seed(owner);
    const coHost = await bindCoHost(owner, room);
    const approval = { ...reserve(room), session: coHost.handle };
    assert.equal((await run({ ...context(room), action: "disconnect" })).code, "ok");
    assert.equal((await run(approval)).code, "host_absent");
    assert.equal(
      (await run({ ...context(room, room.host, room.host, 2), action: "resume" })).code,
      "ok",
    );
    assert.equal((await run(approval)).code, "reserved");
    assert.equal(
      Number((await inspect("SELECT deadline FROM tm.room WHERE id=$1", [room.room]))[0].deadline),
      room.deadline,
    );
  });

  await t.test("I and J · paired device, independent room progress", async () => {
    const q = await seed(owner);
    await connect(q);
    const paired = randomUUID();
    await inspect(
      "INSERT INTO tm.device(room,id,person,expires,paired) VALUES($1,$2,$3,tm.now_ms()+60000,true)",
      [q.room, paired, q.a.id],
    );
    assert.equal(
      (await run({ ...context(q, q.a, q.a, 2), device: paired, action: "companion" })).code,
      "ok",
    );
    assert.equal(await count(owner, q), 2);
    const other = await seed(owner);
    const result = await app.transaction(async (c) => {
      await execute(c, reserve(q, q.b));
      return run(reserve(other));
    });
    assert.equal(result.code, "reserved");
    assert.equal(await count(owner, other), 2);
  });

  await t.test("L · commit then lose delivery, recover by key, revoke session", async () => {
    const q = await seed(owner);
    const a = reserve(q);
    const before = performance.now();
    await assert.rejects(
      run(a).then(() => {
        throw new Error("delivery_lost");
      }),
      /delivery_lost/,
    );
    t.diagnostic(
      "L · one warm admission including delivery failure ms " +
        (performance.now() - before).toFixed(2),
    );
    const recovered = await run(a);
    assert.equal(recovered.code, "reserved");
    assert.deepEqual(await run(a), recovered);
    assert.equal(await count(owner, q), 2);
    assert.equal((await run({ ...context(q, q.a), action: "revoke" })).code, "ok");
    assert.notEqual((await run(a)).code, "reserved");
    assert.equal(
      (await run({ ...context(q, q.a), action: "redeem", reference: recovered.ticket })).code,
      "denied",
    );
    assert.equal(await count(owner, q), 1);
    const revokedIssuer = await seed(owner);
    const ticket = await hold(revokedIssuer);
    assert.equal((await run({ ...context(revokedIssuer), action: "revoke" })).code, "ok");
    assert.equal(
      (
        await run({
          ...context(revokedIssuer, revokedIssuer.a),
          action: "redeem",
          reference: ticket,
        })
      ).code,
      "closed",
    );
    assert.equal(await count(owner, revokedIssuer), 0);
  });

  await t.test("K · restart, restricted logical backup and isolated restore", async () => {
    const q = await seed(owner);
    // A public control restore also requires an identity, unlike legacy seat-only trials.
    await sql(owner, "INSERT INTO tm.email_identity(account,email) VALUES($1,$2)", [
      q.account,
      `${q.account}@example.invalid`,
    ]);
    const cmd = reserve(q);
    assert.equal((await run(cmd)).code, "reserved");
    assert.equal((await run({ ...context(q, q.host, q.a), action: "remove" })).code, "ok");
    assert.equal((await run({ ...context(q, q.b), action: "revoke" })).code, "ok");
    const before = await migrator.transaction(fingerprint);
    assert.equal(app.busy + owner.busy + migrator.busy, 0);
    await close();
    await close();
    await assert.rejects(run(cmd), /pool_closed/);
    await stop("test");
    await offlineAuth();
    assert.ok(q.session);
    const offline = new Database("test");
    try {
      await assert.rejects(sessions(offline).lookup(q.session.handle), /database_unavailable/);
      await assert.rejects(
        control(
          offline,
          { account: q.session.handle, guest: null, host: null, pre: null },
          "restore",
          {},
        ),
        /database_unavailable/,
      );
      assert.equal(offline.busy, 0);
    } finally {
      await offline.close();
    }
    const time = performance.now();
    await start("test");
    t.diagnostic(`K · restart ms ${(performance.now() - time).toFixed(2)}`);
    const admin = new Database("test", "operator");
    const runtime = new Database("test");
    const migration = new Database("test", "migration");
    try {
      const read = (text: string, values: unknown[] = []) => sql(admin, text, values);
      assert.deepEqual(
        (
          await control(
            runtime,
            { account: q.session.handle, guest: null, host: null, pre: null },
            "restore",
            {},
          )
        ).result,
        { kind: "idle" },
      );
      assert.equal(
        Number((await read("SELECT deadline FROM tm.room WHERE id=$1", [q.room]))[0].deadline),
        q.deadline,
      );
      assert.equal((await read("SELECT * FROM tm.removal WHERE room=$1", [q.room])).length, 1);
      assert.equal((await read("SELECT * FROM tm.invalidation WHERE room=$1", [q.room])).length, 2);
      assert.equal((await meetingCommand(runtime, cmd)).code, "denied");
      assert.ok(await sessions(runtime).lookup(q.session.handle));
      assert.equal(
        (await meetingCommand(runtime, { ...context(q, q.b), action: "revoke" })).code,
        "denied",
      );
      const stale = await restoreCases(admin);
      const keep = (await read("SELECT id FROM tm.account ORDER BY id"))
        .map((r) => r.id)
        .filter((id) => id !== q.account && id !== stale.removed);
      assert.ok(keep.length > 0);
      assert.equal(
        (await read("SELECT 1 FROM tm.email_challenge WHERE address=$1", [evidence.other])).length,
        1,
      );
      const archive = postgresTool("test", "pg_dump", [
        "-w",
        "-Fc",
        "-a",
        "-t",
        "tm.account",
        "-t",
        "tm.email_identity",
        "-t",
        "tm.password_credential",
        "-d",
        "together_meet_test",
      ]);
      await stale.mutate();
      const fences = postgresTool("test", "pg_dump", [
        "-w",
        "-Fc",
        "-a",
        "-t",
        "tm.account_fence",
        "-d",
        "together_meet_test",
      ]);
      // This deletion marker is held outside the backup. No runtime readers
      // are allowed during the clean rebuild and replay.
      const deleted = q.account;
      await read("DELETE FROM tm.room WHERE id=$1", [q.room]);
      await read("DELETE FROM tm.account WHERE id=$1", [deleted]);
      const restore = performance.now();
      await reset(admin);
      await migrate(migration);
      postgresTool(
        "test",
        "pg_restore",
        ["-w", "--single-transaction", "-a", "-d", "together_meet_test"],
        fences,
      );
      postgresTool(
        "test",
        "pg_restore",
        ["-w", "--single-transaction", "-a", "-d", "together_meet_test"],
        archive,
      );
      await read("DELETE FROM tm.account WHERE id=$1", [deleted]);
      await stale.check();
      const reconcile = async () =>
        (await sql(migration, "SELECT tm.reconcile_restored_identity() AS n"))[0].n;
      assert.equal(await reconcile(), 2);
      assert.equal(await reconcile(), 0);
      await stale.check();
      assert.deepEqual(
        (await read("SELECT id FROM tm.account ORDER BY id")).map((r) => r.id),
        keep,
      );
      await migrate(migration, true);
      assert.equal(await migration.transaction(fingerprint), before);
      await assert.rejects(sql(runtime, "SELECT * FROM tm.account"), /database_42501/);
      assert.equal(await sessions(runtime).lookup(q.session.handle), null);
      assert.equal((await read("SELECT 1 FROM tm.account_session")).length, 0);
      assert.equal(
        (await read("SELECT 1 FROM tm.email_identity JOIN tm.password_credential USING(account)"))
          .length,
        6,
      );
      assert.equal((await read("SELECT 1 FROM tm.email_challenge")).length, 0);
      for (const name of [evidence.email, evidence.other]) {
        const identity = (
          await read("SELECT verified,offline_verified FROM tm.email_identity WHERE email=$1", [
            name,
          ])
        )[0];
        assert.equal(identity.verified, name === evidence.email);
        assert.equal(identity.offline_verified, name === evidence.email);
      }
      assert.equal((await meetingCommand(runtime, cmd)).code, "denied");
      for (const row of await read(
        "SELECT (SELECT count(*) FROM tm.member)+(SELECT count(*) FROM tm.device)+(SELECT count(*) FROM tm.room)+(SELECT count(*) FROM tm.breakout) AS live",
      ))
        assert.equal(Number(row.live), 0);
      t.diagnostic(
        "archive bytes " +
          Buffer.from(archive, "base64").length +
          ", rebuild and restore ms " +
          (performance.now() - restore).toFixed(2) +
          ", durable survivors " +
          keep.length,
      );
      assert.equal(runtime.busy + admin.busy + migration.busy, 0);
    } finally {
      await Promise.all([admin.close(), runtime.close(), migration.close()]);
    }
  });
  await lifecycleTests(t);
  await externalTests(t);
  await passkeyTests(t);
  await transferTests(t);
  // Run after recovery. The earlier quota fixtures exhaust the anonymous
  // creator budget and the restore drill verifies an exact credential set.
  const supervisor = new Database("test", "operator");
  const runtime = new Database("test");
  try {
    await breakoutTests(t, supervisor, runtime);
    await continuityTests(t, supervisor, runtime);
    await plannerTests(t, supervisor, runtime);
    assert.equal(supervisor.busy + runtime.busy, 0);
  } finally {
    await Promise.all([supervisor.close(), runtime.close()]);
  }
});
