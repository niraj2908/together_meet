import { createApp } from "../../apps/api/src/app.ts";
import { controlEvent, controlPath } from "../../packages/contracts/src/index.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type {
  Snapshot,
  Person,
  Control,
  ControlBody,
  ControlResult,
} from "../../packages/contracts/src/index.ts";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { control, executeControl, type Caller } from "../../apps/api/src/database/control.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import type { Database, Connection } from "../../apps/api/src/database/pool.ts";
import { issueSession, SessionHandle } from "../../apps/api/src/database/sessions.ts";
import { sql, contend } from "./fixtures.ts";

const key = () => ({ key: randomUUID() });
export const mutation = (s: Snapshot, target?: Person) => ({
  ...key(),
  room: s.room,
  version: String(s.version),
  revision: String(s.revision),
  ...(target ? { target: target.id, expected: String(target.revision) } : {}),
});
export function snapshot(x: ControlResult) {
  if (!("kind" in x && x.kind === "snapshot"))
    throw new Error(`unexpected ${"error" in x ? x.error : x.kind}`);
  return x;
}
export function person(s: Snapshot, id: string) {
  const p = s.people.find((row) => row.id === id);
  assert.ok(p);
  return p;
}

export function controlFixtures(owner: Database, db: Database) {
  const account = (verified = false) =>
    owner.transaction(async (c) => {
      const id = randomUUID();
      await c.query("INSERT INTO tm.account(id) VALUES($1)", [id]);
      await c.query("INSERT INTO tm.email_identity(account,email,verified) VALUES($1,$2,$3)", [
        id,
        `${id}@example.invalid`,
        verified,
      ]);
      const { handle } = await issueSession(c, id);
      return { account: handle, host: null, guest: null, pre: null };
    });
  const run = async (auth: Caller, op: Control, input: ControlBody) =>
    (await control(db, auth, op, input)).result;
  const sync = async (auth: Caller, room: string) => snapshot(await run(auth, "sync", { room }));
  const act = async (auth: Caller, op: Control, s: Snapshot, target?: Person) =>
    snapshot(await run(auth, op, mutation(s, target)));
  const setup = async (verified?: Awaited<ReturnType<typeof account>>) => {
    const host = verified ?? (await account(true));
    const first = (await instant(db, host, "create", key())).result;
    assert.ok("kind" in first && first.kind === "host");
    const { room } = first;
    const started = (await instant(db, host, "start", { room, version: String(first.version) }))
      .result;
    assert.ok("version" in started);
    const link = (await instant(db, host, "invite", { room, version: String(started.version) }))
      .result;
    assert.ok("reference" in link);
    return { host, room, locator: link.reference };
  };
  const guest = async (locator: string, name = "सीमा from Pune") => {
    const base = { pre: SessionHandle.create(), account: null, guest: null, host: null };
    const input = { locator, name, ...key() };
    const result = await control(db, base, "guest", input);
    assert.ok(result.issued, "guest grant expected");
    const auth = { ...base, guest: result.issued };
    const retry = await control(db, auth, "guest", input);
    assert.ok(!retry.issued && "kind" in retry.result && retry.result.kind === "lobby");
    return auth;
  };
  const connect = async (user: Caller, room: string) => {
    const approved = await sync(user, room);
    assert.equal(approved.status, "approved");
    assert.ok(approved.until - approved.now <= 30000);
    const admitted = await act(user, "redeem", approved);
    assert.ok(admitted.until - admitted.now <= 15000);
    return act(user, "connect", admitted);
  };
  const freeze = async (ms: number, work: (c: Connection) => Promise<void>) => {
    assert.ok(Number.isSafeInteger(ms));
    await assert.rejects(
      owner.transaction(async (c) => {
        await c.query(
          `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${ms}::bigint'`,
        );
        await work(c);
        throw new DatabaseError("clock_rollback");
      }),
      /clock_rollback/,
    );
  };
  const command = (user: Caller, op: Control, data: ControlBody) => async (c: Connection) =>
    (await executeControl(c, user, op, data)).result;
  return { account, run, sync, act, setup, guest, connect, freeze, command };
}
export async function controlTests(t: TestContext, owner: Database, db: Database) {
  const { account, run, sync, act, setup, guest, connect, freeze, command } = controlFixtures(
    owner,
    db,
  );
  await t.test(
    "guest grant is independent, private, scoped and fenced by withdrawal, rejection and removal",
    async () => {
      const { host, room, locator } = await setup();
      const a = await guest(locator, "  चित्रा   <b>  ");
      const b = await guest(locator);
      const w = await sync(a, room);
      assert.equal(w.people.length + w.count, 0);
      assert.equal(w.status, "waiting");
      const denied = { error: "denied" };
      assert.deepEqual(await run({ ...a, guest: b.guest }, "sync", { room }), denied);
      assert.deepEqual(await run(a, "sync", { room: (await setup()).room }), denied);
      assert.deepEqual(await run(a, "lock", mutation(w)), denied);
      const h = await sync(host, room);
      assert.equal(h.count, 1);
      assert.equal(person(h, w.self).name, "चित्रा <b>");
      assert.deepEqual(await run(b, "withdraw", mutation(await sync(b, room))), {
        kind: "terminal",
        reason: "withdrawn",
      });
      const c = await guest(locator);
      const wc = await sync(c, room);
      await act(host, "reject", h, person(await sync(host, room), wc.self));
      assert.deepEqual(await run(c, "sync", { room }), { kind: "terminal", reason: "rejected" });
      const admission = mutation(h, person(h, w.self));
      snapshot(await run(host, "admit", admission));
      assert.deepEqual(await run(host, "admit", admission), { error: "stale" });
      const inside = await connect(a, room);
      assert.equal(inside.count, 2);
      assert.equal(inside.people.length, 2);
      assert.deepEqual(await run(a, "offer", mutation(inside, person(inside, h.self))), denied);
      await act(host, "remove", h, person(inside, w.self));
      assert.deepEqual(await run(a, "sync", { room }), { kind: "terminal", reason: "removed" });
      assert.deepEqual(await run(a, "guest", { ...key(), locator, name: "fresh" }), {
        error: "invalid_meeting",
      });
      assert.equal(
        (
          await sql(
            owner,
            "SELECT count(*)::int AS n FROM tm.member WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1) AND label IS NOT NULL",
            [room],
          )
        )[0].n,
        0,
      );
      await assert.rejects(sql(db, "SELECT guest_key,label FROM tm.member"), /database_42501/);
    },
  );
  await t.test(
    "held seat expires, failed first connection releases, leave and control grace are bounded",
    async () => {
      const { host, room, locator } = await setup();
      const a = await guest(locator);
      const h = await sync(host, room);
      const w = await sync(a, room);
      await act(host, "admit", h, person(h, w.self));
      const approved = await sync(a, room);
      const at = async (c: Connection, user: Caller) =>
        (await executeControl(c, user, "sync", { room })).result;
      await freeze(approved.until, async (c) => {
        assert.equal(snapshot(await at(c, a)).status, "waiting");
      });
      const ticket = await act(a, "redeem", approved);
      await freeze(ticket.until, async (c) => {
        assert.deepEqual(await at(c, a), { kind: "terminal", reason: "expired" });
      });
      const joined = await act(a, "connect", ticket);
      const away = await act(a, "disconnect", joined);
      assert.equal(away.status, "reconnecting");
      await freeze(away.until, async (c) => {
        const end = await at(c, a);
        assert.ok("kind" in end && end.kind === "terminal");
      });
      const back = await act(a, "resume", away);
      assert.equal(back.count, 2);
      assert.deepEqual(await run(a, "leave", mutation(back)), { kind: "terminal", reason: "left" });
      const lost = await act(host, "disconnect", await sync(host, room));
      assert.equal(lost.status, "reconnecting");
      assert.equal((await sync(host, room)).status, "connected");
      const [{ seen }] = await sql(owner, "SELECT seen FROM tm.room WHERE public_ref=$1", [room]);
      await freeze(Number(seen) + 60000, async (c) =>
        assert.deepEqual(await at(c, host), { kind: "terminal", reason: "ended" }),
      );
    },
  );
  await t.test("passkey sessions cannot offer or receive password-only delegation", async () => {
    const { host, room, locator } = await setup();
    const member = await account(true);
    await instant(db, member, "join", { ...key(), locator });
    await act(host, "all", await sync(host, room));
    const attendee = await connect(member, room);
    const password = await sync(host, room);
    assert.ok(person(password, attendee.self).eligible);
    const mark = (handle: SessionHandle, via: boolean) =>
      sql(owner, "UPDATE tm.account_session SET via_passkey=$2 WHERE digest=sha256($1)", [
        SessionHandle.parameter(handle),
        via,
      ]);
    await mark(member.account, true);
    const current = await sync(host, room);
    assert.equal(person(current, attendee.self).eligible, false);
    assert.deepEqual(await run(host, "offer", mutation(current, person(current, attendee.self))), {
      error: "denied",
    });
    await mark(member.account, false);
    await mark(host.account, true);
    const restricted = await sync(host, room);
    assert.equal(person(restricted, attendee.self).eligible, false);
    assert.deepEqual(
      await run(host, "offer", mutation(restricted, person(restricted, attendee.self))),
      { error: "denied" },
    );
    await mark(host.account, false);
    await act(host, "offer", current, person(current, attendee.self));
    await mark(member.account, true);
    const asked = await sync(member, room);
    assert.equal(asked.offer, false);
    assert.deepEqual(await run(member, "accept", mutation(asked)), { error: "denied" });
  });

  await t.test(
    "verified delegation needs acceptance and fresh revisions, owner absence freezes approvals",
    async () => {
      const { host, room, locator } = await setup();
      const moderator = await account(true);
      const other = await account();
      for (const user of [moderator, other]) await instant(db, user, "join", { ...key(), locator });
      const h = await sync(host, room);
      await act(host, "all", h);
      const co = await connect(moderator, room);
      const regular = await connect(other, room);
      const source = await sync(host, room);
      assert.deepEqual(await run(host, "offer", mutation(source, person(source, regular.self))), {
        error: "denied",
      });
      assert.deepEqual(await run(moderator, "accept", mutation(co)), { error: "denied" });
      await act(host, "offer", source, person(source, co.self));
      const asked = await sync(moderator, room);
      assert.ok(asked.offer);
      const yes = await act(moderator, "accept", asked);
      assert.equal(yes.role, "coHost");
      assert.deepEqual(await run(moderator, "remove", mutation(yes, person(yes, h.self))), {
        error: "stale",
      });
      const applicant = await guest(locator);
      await act(host, "disconnect", source);
      const absent = await sync(moderator, room);
      assert.ok(!absent.present);
      assert.deepEqual(await run(moderator, "all", mutation(absent)), { error: "denied" });
      const locked = await act(moderator, "lock", absent);
      assert.deepEqual(await run(moderator, "unlock", mutation(locked)), { error: "denied" });
      const returned = await sync(host, room);
      await act(host, "demote", returned, person(returned, co.self));
      assert.deepEqual(await run(moderator, "unlock", mutation(locked)), { error: "stale" });
      await act(host, "unlock", returned);
      assert.equal((await sync(applicant, room)).status, "waiting");
    },
  );

  await t.test(
    "lost host contact cancels holds, recovery never extends waiting or participant grace",
    async () => {
      const { host, room, locator } = await setup();
      const user = await guest(locator);
      const start = await sync(user, room);
      const ownerState = await sync(host, room);
      const approval = await act(host, "admit", ownerState, person(ownerState, start.self));
      await act(host, "disconnect", approval);
      assert.equal((await sync(user, room)).until, start.until);
      const back = await sync(host, room);
      const hold = await act(host, "admit", back, person(back, start.self));
      const locked = await act(host, "lock", hold);
      assert.equal((await sync(user, room)).status, "waiting");
      const unlocked = await act(host, "unlock", locked);
      assert.equal(person(unlocked, start.self).state, "waiting");
      await act(host, "admit", unlocked, person(unlocked, start.self));
      const inside = await connect(user, room);
      const [{ contact }] = await sql(owner, "SELECT contact FROM tm.member WHERE alias=$1", [
        inside.self,
      ]);
      await freeze(Number(contact) + 20000, async (c) => {
        const state = snapshot((await executeControl(c, user, "sync", { room })).result);
        assert.equal(state.status, "reconnecting");
        assert.equal(state.until, Number(contact) + 60000);
        const resumed = snapshot((await executeControl(c, user, "resume", mutation(state))).result);
        assert.equal(resumed.status, "connected");
        assert.equal(resumed.deadline, inside.deadline);
      });
      assert.equal((await sync(user, room)).revision, inside.revision);
      assert.deepEqual(await run(user, "restore", { scope: "host" }), { kind: "idle" });
      assert.equal(snapshot(await run(user, "restore", { scope: "guest" })).self, inside.self);
    },
  );

  await t.test(
    "an abandoned guest request expires before a new room can use the browser",
    async () => {
      const first = await setup();
      const user = await guest(first.locator);
      const w = await sync(user, first.room);
      const second = await setup();
      const request = { name: "Next", locator: second.locator, ...key() };
      assert.deepEqual(await run(user, "guest", request), { error: "invalid_meeting" });
      await freeze(w.until, async (c) => {
        // Observe a current host in the destination while the old room was abandoned.
        await c.query(
          "UPDATE tm.room SET observed=tm.now_ms(),seen=tm.now_ms() WHERE public_ref=$1",
          [second.room],
        );
        const entry = await executeControl(c, user, "guest", request);
        assert.ok(entry.issued);
        const previous = await c.query("SELECT state,label FROM tm.member WHERE alias=$1", [
          w.self,
        ]);
        assert.deepEqual(previous.rows, [{ state: "left", label: null }]);
      });
      assert.equal((await sync(user, first.room)).status, "waiting");
    },
  );

  await t.test(
    "bulk and simultaneous last-seat approvals serialize and roll back cleanly",
    async (t) => {
      const { host, room, locator } = await setup();
      const a = await guest(locator),
        b = await guest(locator);
      const x = await sync(a, room),
        y = await sync(b, room);
      await owner.transaction(async (c) => {
        await c.query(
          `INSERT INTO tm.member(room,person,role,device,state,label,contact)
     SELECT id,gen_random_uuid(),'guest',gen_random_uuid(),'connected','Fixture',tm.now_ms()
     FROM tm.room CROSS JOIN generate_series(1,98) WHERE public_ref=$1`,
          [room],
        );
        await c.query(
          `INSERT INTO tm.device(room,id,person,expires)
     SELECT room,device,person,tm.now_ms()+600000 FROM tm.member
     WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1) AND label='Fixture'`,
          [room],
        );
      });
      const h = await sync(host, room);
      assert.equal(h.count, 99);
      const approve = (id: string) => command(host, "admit", mutation(h, person(h, id)));
      const race = await contend(owner, db, approve(x.self), approve(y.self));
      assert.ok(race.first && snapshot(race.first).outcome === "ok");
      assert.deepEqual(race.second, { error: "capacity_full" });
      const count = async () =>
        Number(
          (
            await sql(
              owner,
              `SELECT count(*) AS n FROM tm.member WHERE room=
   (SELECT id FROM tm.room WHERE public_ref=$1) AND state IN ('connected','reconnecting','approved','admitted')`,
              [room],
            )
          )[0].n,
        );
      assert.equal(await count(), 100);
      const locked = await act(host, "lock", h);
      assert.equal(await count(), 99);
      const unlocked = await act(host, "unlock", locked);
      assert.equal(person(unlocked, x.self).state, "waiting");
      const retry = await contend(
        owner,
        db,
        command(host, "admit", mutation(unlocked, person(unlocked, y.self))),
        command(host, "all", mutation(unlocked)),
        true,
      );
      assert.equal(snapshot(retry.second).outcome, "bulk:1:1");
      assert.equal(await count(), 100);
      const remaining = snapshot(retry.second).people.find((p) => p.state === "waiting");
      assert.ok(remaining);
      await connect(remaining.id === x.self ? b : a, room);
      const full = await sync(host, room);
      assert.equal(full.count, 100);
      const first = snapshot(await run(host, "group-create", { ...mutation(full), name: "North" }));
      const both = snapshot(await run(host, "group-create", { ...mutation(first), name: "South" }));
      const bytes = async () =>
        Number(
          (
            await sql(
              owner,
              `
        SELECT sum(pg_column_size(m))+(SELECT sum(pg_column_size(g)) FROM tm.breakout g WHERE g.room=q.id) AS n
        FROM tm.member m JOIN tm.room q ON q.id=m.room WHERE q.public_ref=$1 GROUP BY q.id`,
              [room],
            )
          )[0].n,
        );
      const before = await bytes();
      let queries = 0;
      const start = performance.now();
      const distributed = await db.transaction(async (c) => {
        const measured = new Proxy(c, {
          get(client, field) {
            if (field !== "query") return Reflect.get(client, field);
            return (...args: unknown[]) => {
              queries++;
              return Reflect.apply(client.query, client, args);
            };
          },
        });
        return snapshot(
          (await executeControl(measured, host, "group-distribute", mutation(both))).result,
        );
      });
      assert.equal(queries, 1);
      const elapsed = performance.now() - start;
      const growth = (await bytes()) - before;
      assert.deepEqual(
        distributed.groups?.map((g) => distributed.people.filter((p) => p.group === g.id).length),
        [50, 49],
      );
      assert.equal(await count(), 100);
      assert.deepEqual(await run(host, "admit", mutation(distributed, remaining)), {
        error: "capacity_full",
      });
      const main = await act(host, "group-close-all", distributed);
      assert.equal(main.count, 100);
      assert.ok(main.people.every((p) => !p.group));
      t.diagnostic(
        `100 seats distribution ms ${elapsed.toFixed(2)} snapshot bytes ${Buffer.byteLength(JSON.stringify(distributed))} row growth ${growth} B busy after ${db.busy}`,
      );
      t.diagnostic(
        `final seat and rollback lock waits ms ${race.elapsed.toFixed(1)}, ${retry.elapsed.toFixed(1)}`,
      );
    },
  );
  await t.test(
    "lock, removal, closure and session logout fence pending operations after lock waits",
    async () => {
      const { host, room, locator } = await setup();
      const a = await guest(locator);
      const w = await sync(a, room);
      const h = await sync(host, room);
      const locked = await contend(
        owner,
        db,
        command(host, "lock", mutation(h)),
        command(host, "admit", mutation(h, person(h, w.self))),
      );
      assert.deepEqual(locked.second, { error: "stale" });
      const lock = await sync(host, room);
      assert.deepEqual(await run(host, "admit", mutation(lock, person(lock, w.self))), {
        error: "locked",
      });
      const opened = await act(host, "unlock", lock);
      await act(host, "admit", opened, person(opened, w.self));
      const away = await act(a, "disconnect", await connect(a, room));
      const latest = await sync(host, room);
      const removed = await contend(
        owner,
        db,
        command(host, "remove", mutation(latest, person(latest, w.self))),
        command(a, "resume", mutation(away)),
      );
      assert.deepEqual(removed.second, { kind: "terminal", reason: "removed" });
      const newcomer = await guest(locator);
      const pending = await sync(newcomer, room);
      const current = await sync(host, room);
      const ended = await contend(
        owner,
        db,
        async (c) =>
          c.query("SELECT tm.instant('end',$1,null,null,$2,null,$3,null,null)", [
            SessionHandle.parameter(host.account),
            room,
            current.version,
          ]),
        command(host, "admit", mutation(current, person(current, pending.self))),
      );
      assert.deepEqual(ended.second, { kind: "terminal", reason: "ended" });
      const second = await setup();
      const previous = await sync(second.host, second.room);
      const revoked = await contend(
        owner,
        db,
        async (c) =>
          c.query("SELECT tm.session_action('logout',$1,null,null)", [
            SessionHandle.parameter(second.host.account),
          ]),
        command(second.host, "lock", mutation(previous)),
      );
      assert.deepEqual(revoked.second, { error: "expired" });
      assert.equal(db.busy, 0);
    },
  );

  await t.test(
    "authenticated transport reconciles missed approvals, rejects forged guest and loses authority on removal",
    async (t) => {
      const { host, room, locator } = await setup();
      const app = createApp({ environment: "test", port: 5239 });
      const headers = { host: "127.0.0.1:5239", origin: "http://127.0.0.1:5239" };
      try {
        const initial = await app.inject({ url: "/api/v1/auth/session", headers });
        const csrf = initial.json().csrf;
        const pre = initial.cookies.find((c) => c.name === "tm-local-pre");
        assert.ok(pre?.httpOnly);
        let cookie = `${pre.name}=${pre.value}`;
        const send = (op: Control, payload: ControlBody, token = csrf) =>
          app.inject({
            url: controlPath + op,
            method: "POST",
            payload,
            headers: { ...headers, cookie, "x-csrf-token": token },
          });
        const read = async (op: Control, body: ControlBody) => {
          const res = await send(op, body);
          const data: unknown = res.json();
          assert.ok(controlEvent(data) && "kind" in data && data.kind === "update");
          assert.ok(
            !res.body.includes(pre.value) &&
              !res.body.includes(csrf) &&
              !res.body.includes(locator),
          );
          return data;
        };
        assert.equal(
          (await send("guest", { locator, name: "Asha", ...key() }, "")).statusCode,
          403,
        );
        assert.equal((await send("guest", { locator, name: "", ...key() })).statusCode, 400);
        const entry = await send("guest", { locator, name: "आशा", ...key() });
        const grant = entry.cookies.find((c) => c.name === "tm-local-guest");
        assert.ok(grant?.httpOnly && !entry.body.includes(grant.value));
        assert.equal((await send("sync", { room })).statusCode, 409);
        cookie += `; ${grant.name}=${grant.value}`;
        const pending = await read("sync", { room });
        assert.equal((await send("sync", { room, scope: "guest" })).statusCode, 400);
        assert.equal((await send("watch", { room, tag: pending.tag }, "invalid")).statusCode, 403);
        assert.equal(pending.data.people.length, 0);
        const h = await sync(host, room);
        await act(host, "admit", h, person(h, pending.data.self));
        const approval = await read("watch", { room, tag: pending.tag });
        assert.equal(approval.data.status, "approved");
        const admitted = await read("redeem", mutation(approval.data));
        const online = await read("connect", mutation(admitted.data));
        const memory = process.memoryUsage().rss;
        for (const n of [1, 4, 8]) {
          const start = performance.now();
          await Promise.all(Array.from({ length: n }, () => read("sync", { room })));
          t.diagnostic(
            `${n} concurrent control reads in ${(performance.now() - start).toFixed(1)} ms`,
          );
        }
        t.diagnostic(`combined test process RSS delta bytes ${process.memoryUsage().rss - memory}`);
        const active = await sync(host, room);
        await act(host, "remove", active, person(active, pending.data.self));
        assert.deepEqual((await send("watch", { room, tag: online.tag })).json(), {
          kind: "terminal",
          reason: "removed",
        });
        assert.equal(db.busy, 0);
      } finally {
        await app.close();
      }
    },
  );
}
