import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Snapshot } from "../../packages/contracts/src/index.ts";
import { executeControl } from "../../apps/api/src/database/control.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import { Database } from "../../apps/api/src/database/pool.ts";
import { fixture } from "./lifecycle.ts";
import { SessionHandle } from "../../apps/api/src/database/sessions.ts";
import { eventFor } from "../../apps/api/src/updates.ts";
import { controlFixtures, mutation, person, snapshot } from "./control.ts";
import { contend, sql } from "./fixtures.ts";

export async function breakoutTests(t: TestContext, owner: Database, db: Database) {
  const { run, act, sync, guest, setup, connect, freeze, command } = controlFixtures(owner, db);
  const squad = async (verified?: Parameters<typeof setup>[0]) => {
    const { room, host, locator } = await setup(verified);
    const a = await guest(locator, "One"),
      b = await guest(locator, "Two"),
      c = await guest(locator, "Three");
    await act(host, "all", await sync(host, room));
    const x = await connect(a, room),
      y = await connect(b, room),
      z = await connect(c, room);
    const first = snapshot(
      await run(host, "group-create", { ...mutation(await sync(host, room)), name: "  समूह  १ " }),
    );
    const h = snapshot(await run(host, "group-create", { ...mutation(first), name: "Panel B" }));
    assert.ok(h.groups && h.groups.length === 2);
    const [left, right] = h.groups;
    assert.ok(left && right);
    assert.equal(left.name, "समूह १");
    return { room, host, locator, a, b, c, x, y, z, h, left: left.id, right: right.id };
  };
  const move = (s: Snapshot, p: Snapshot, group: string) => ({
    ...mutation(s, person(s, p.self)),
    group,
  });
  const visit = (s: Snapshot, group: string) => ({ ...mutation(s), group });
  const stale = { error: "stale" };
  const rows = async (room: string) =>
    sql(
      owner,
      `SELECT count(*)::int AS n FROM tm.breakout g
    JOIN tm.room q ON q.id=g.room WHERE q.public_ref=$1`,
      [room],
    );

  await t.test(
    "breakouts isolate pending assignments, active rosters, watches, reconnects and returns",
    async (t) => {
      const { host, room, h, a, b, c, x, y, z, left, right } = await squad();
      assert.deepEqual(await run(a, "group-create", { ...mutation(x), name: "Spoof" }), {
        error: "denied",
      });
      const op = move(h, x, left);
      const started = performance.now();
      const assigned = snapshot(await run(host, "group-assign", op));
      const elapsed = performance.now() - started;
      assert.deepEqual(await run(host, "group-assign", op), stale);
      const pending = await sync(a, room);
      assert.equal(pending.placement?.inside, false);
      assert.equal(pending.count, 1);
      assert.equal(pending.people[0]?.id, x.self);
      assert.equal(pending.groups, undefined);
      assert.deepEqual(await run(a, "group-enter", visit(pending, right)), stale);
      assert.deepEqual(await run(a, "group-enter", visit(x, left)), stale);
      const entering = visit(pending, left);
      const entered = snapshot(await run(a, "group-enter", entering));
      assert.deepEqual(await run(a, "group-enter", entering), stale);
      assert.equal(entered.placement?.inside, true);
      const main = await sync(c, room);
      assert.ok(!main.people.some((p) => p.id === x.self));
      assert.ok(!JSON.stringify(main).includes(left));
      const tick = eventFor(entered);
      assert.ok("kind" in tick && tick.kind === "update");
      const second = snapshot(await run(host, "group-assign", move(assigned, y, right)));
      const other = snapshot(await run(b, "group-enter", visit(await sync(b, room), right)));
      assert.equal(other.count, 1);
      assert.equal(JSON.stringify(other).includes("One"), false);
      const unchanged = eventFor(await sync(a, room), tick.tag);
      assert.ok("kind" in unchanged && unchanged.kind === "unchanged");
      await run(host, "group-assign", move(second, z, left));
      await run(c, "group-enter", visit(await sync(c, room), left));
      const joined = await sync(a, room);
      assert.deepEqual(joined.people.map((p) => p.name).sort(), ["One", "Three"]);
      const away = await act(a, "disconnect", joined);
      assert.ok(!away.placement && !away.people.length);
      const back = await act(a, "resume", away);
      assert.equal(back.placement?.id, left);
      assert.equal(back.count, 2);
      const next = snapshot(
        await run(host, "group-assign", move(await sync(host, room), x, right)),
      );
      assert.equal(next.count, 4);
      assert.equal(next.deadline, h.deadline);
      assert.deepEqual(await run(a, "group-return", visit(back, left)), stale);
      const moved = await sync(a, room);
      assert.equal(moved.count, 1);
      assert.equal(moved.placement?.id, right);
      assert.equal((await sync(c, room)).count, 1);
      const restored = eventFor(moved, tick.tag);
      assert.ok(
        "kind" in restored &&
          restored.kind === "update" &&
          !JSON.stringify(restored).includes(left),
      );
      const renamed = snapshot(
        await run(host, "group-rename", { ...visit(next, right), name: "Second" }),
      );
      assert.deepEqual(await run(a, "group-enter", visit(moved, right)), stale);
      const home = snapshot(await run(a, "group-return", visit(await sync(a, room), right)));
      assert.equal(home.count, 2);
      assert.ok(!home.placement);
      assert.equal((await sync(b, room)).placement?.name, "Second");
      const recalled = await act(host, "group-recall", renamed, person(renamed, y.self));
      assert.equal((await sync(b, room)).placement, undefined);
      const closed = snapshot(await run(host, "group-close", visit(recalled, left)));
      assert.equal(closed.groups?.length, 1);
      assert.equal((await sync(c, room)).placement, undefined);
      assert.deepEqual(await run(host, "group-assign", move(closed, z, left)), stale);
      assert.equal(db.busy, 0);
      t.diagnostic(
        `assignment ms ${elapsed.toFixed(2)} single-member snapshot bytes ${Buffer.byteLength(JSON.stringify(entered))}`,
      );
    },
  );

  await t.test(
    "breakout CAS serializes conflicting moves and rejects stale entry after lock, rollback and removal",
    async (t) => {
      const { host, room, h, a, x, left, right } = await squad();
      const assign = command(host, "group-assign", move(h, x, left));
      const other = command(host, "group-assign", move(h, x, right));
      const rolled = await contend(owner, db, assign, other, true);
      const assigned = snapshot(rolled.second);
      assert.equal(person(assigned, x.self).group, right);
      const back = await act(host, "group-recall", assigned, person(assigned, x.self));
      const race = await contend(
        owner,
        db,
        command(host, "group-assign", move(back, x, left)),
        command(host, "group-assign", move(back, x, right)),
      );
      assert.deepEqual(race.second, stale);
      const waiting = await sync(a, room);
      const lock = await contend(
        owner,
        db,
        command(host, "lock", mutation(await sync(host, room))),
        command(a, "group-enter", visit(waiting, left)),
      );
      assert.deepEqual(lock.second, stale);
      const locked = await sync(host, room);
      assert.deepEqual(await run(host, "group-assign", move(locked, x, left)), { error: "locked" });
      assert.ok(!(await sync(a, room)).placement);
      const unlocked = await act(host, "unlock", locked);
      assert.deepEqual(await run(a, "group-enter", visit(waiting, left)), stale);
      await run(host, "group-assign", move(unlocked, x, left));
      const entered = snapshot(await run(a, "group-enter", visit(await sync(a, room), left)));
      await act(host, "lock", await sync(host, room));
      const lockedInside = await sync(a, room);
      assert.ok(lockedInside.locked && lockedInside.placement?.inside);
      assert.equal(lockedInside.placement.id, entered.placement?.id);
      const current = await sync(host, room);
      const removed = await contend(
        owner,
        db,
        command(host, "remove", mutation(current, person(current, x.self))),
        command(a, "group-return", visit(lockedInside, left)),
      );
      assert.deepEqual(removed.second, { kind: "terminal", reason: "removed" });
      assert.ok(!JSON.stringify(await sync(host, room)).includes(x.self));
      assert.equal(db.busy, 0);
      t.diagnostic(`blocked conflicting move ms ${race.elapsed.toFixed(2)}`);
    },
  );

  await t.test(
    "group bounds, unrelated roots, restricted owner and direct role denial",
    async () => {
      for (const query of [
        "SELECT * FROM tm.breakout",
        "SELECT breakout FROM tm.member",
        "SELECT tm.root_control(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
        "SELECT tm.change_breakout(NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
      ])
        await assert.rejects(sql(db, query), /database_42501/);
      const pre = { pre: SessionHandle.create(), host: null, account: null, guest: null };
      const anonymous = await instant(db, pre, "restricted", { key: randomUUID() });
      assert.ok(anonymous.issued && "kind" in anonymous.result && anonymous.result.kind === "host");
      const anon = { ...pre, host: anonymous.issued };
      const lobby = anonymous.result;
      await instant(db, anon, "start", { room: lobby.room, version: String(lobby.version) });
      const restricted = await sync(anon, lobby.room);
      assert.ok(!restricted.groups);
      assert.deepEqual(await run(anon, "group-create", { ...mutation(restricted), name: "X" }), {
        error: "denied",
      });
      const { host, h, x } = await squad();
      const foreign = await setup();
      const created = snapshot(
        await run(foreign.host, "group-create", {
          ...mutation(await sync(foreign.host, foreign.room)),
          name: "Separate",
        }),
      );
      assert.ok(created.groups?.[0]);
      assert.deepEqual(await run(host, "group-assign", move(h, x, created.groups[0].id)), stale);
      let latest = h;
      for (let i = 3; i <= 20; i++)
        latest = snapshot(
          await run(host, "group-create", { ...mutation(latest), name: `Group ${i}` }),
        );
      assert.deepEqual(await run(host, "group-create", { ...mutation(latest), name: "21" }), {
        error: "capacity_full",
      });
      assert.deepEqual(await run(host, "group-create", { ...mutation(latest), name: "Group 3" }), {
        error: "bad_request",
      });
      assert.equal((await act(host, "group-close-all", latest)).groups?.length, 0);
      assert.deepEqual(await rows(h.room), [{ n: 0 }]);
      assert.deepEqual(await rows(foreign.room), [{ n: 1 }]);
    },
  );

  await t.test("group cleanup on parent close, host logout and deadline equality", async () => {
    const { host, h, a, room, x, left } = await squad();
    const placed = snapshot(await run(host, "group-assign", move(h, x, left)));
    const pending = await sync(a, room);
    await freeze(h.deadline, async (c) => {
      const expired = (await executeControl(c, a, "group-enter", visit(pending, left))).result;
      assert.deepEqual(expired, { kind: "terminal", reason: "expired" });
      assert.equal((await c.query("SELECT 1 FROM tm.breakout WHERE id=$1", [left])).rowCount, 0);
    });
    assert.deepEqual(await rows(room), [{ n: 2 }]);
    assert.deepEqual(
      (await instant(db, host, "end", { room, version: String(placed.version) })).result,
      { kind: "closed" },
    );
    assert.deepEqual(await rows(room), [{ n: 0 }]);
    const next = await squad();
    const race = await contend(
      owner,
      db,
      (c) =>
        c.query("SELECT tm.session_action('logout',$1,null,null)", [
          SessionHandle.parameter(next.host.account),
        ]),
      command(next.host, "group-distribute", mutation(next.h)),
    );
    assert.deepEqual(race.second, { error: "expired" });
    assert.deepEqual(await rows(next.room), [{ n: 0 }]);
  });

  await t.test(
    "co-host visibility and authority change only at committed ownership transfer",
    async (t) => {
      const issuer = new Database("test", "issuer");
      t.after(() => issuer.close());
      const signed = async () => ({
        account: (await fixture(owner, issuer)).handle,
        host: null,
        guest: null,
        pre: null,
      });
      const { host, h, a, x, left, room, locator } = await squad(await signed());
      const co = await signed();
      await instant(db, co, "join", { key: randomUUID(), locator });
      await act(host, "all", h);
      const connected = await connect(co, room);
      const current = await sync(host, room);
      await act(host, "offer", current, person(current, connected.self));
      await act(co, "accept", await sync(co, room));
      await run(host, "group-assign", move(await sync(host, room), x, left));
      await run(a, "group-enter", visit(await sync(a, room), left));
      const supervisor = await sync(host, room);
      const limited = await sync(co, room);
      assert.ok(!limited.groups && !limited.people.some((p) => p.id === x.self));
      assert.deepEqual(await run(co, "group-close-all", mutation(limited)), { error: "denied" });
      assert.deepEqual(
        await run(co, "remove", mutation(limited, person(supervisor, x.self))),
        stale,
      );
      const sender = await act(
        host,
        "transfer-offer",
        supervisor,
        person(supervisor, connected.self),
      );
      const recipient = await sync(co, room);
      assert.ok(recipient.transfer);
      const transfer = await contend(
        owner,
        db,
        command(co, "transfer-accept", { ...mutation(recipient), transfer: recipient.transfer.id }),
        command(host, "group-close-all", mutation(sender)),
      );
      assert.ok("error" in transfer.second);
      const newHost = await sync(co, room);
      assert.equal(newHost.groups?.length, 2);
      assert.ok(person(newHost, x.self).inside);
      assert.equal((await sync(a, room)).placement?.id, left);
      const former = await sync(host, room);
      assert.ok(!former.groups && !former.people.some((p) => p.id === x.self));
      assert.deepEqual(await run(host, "group-close-all", mutation(former)), { error: "denied" });
      assert.equal((await act(co, "group-close-all", newHost)).count, 5);
      assert.equal((await sync(a, room)).placement, undefined);
    },
  );
}
