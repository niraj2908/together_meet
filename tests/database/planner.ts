import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { instant } from "../../apps/api/src/database/instant.ts";
import { executePlan, plan } from "../../apps/api/src/database/planner.ts";
import { type Connection, Database } from "../../apps/api/src/database/pool.ts";
import { sessions } from "../../apps/api/src/database/sessions.ts";
import {
  localMinute,
  type Plan,
  type PlanAction,
  type PlanInput,
} from "../../packages/contracts/src/index.ts";
import { controlFixtures, snapshot } from "./control.ts";
import { contend, sql } from "./fixtures.ts";
import { erase, fixture } from "./lifecycle.ts";

const key = () => ({ key: randomUUID() });
const details = (at: number) => ({
  title: "Interview",
  zone: "Asia/Kolkata",
  local: localMinute(at, "Asia/Kolkata"),
  at: String(at),
});
const change = (item: { id: string; version: number }) => ({
  ...key(),
  id: item.id,
  version: String(item.version),
});
const nextMinute = () => Math.ceil(Date.now() / 60000) * 60000;
export async function plannerTests(t: TestContext, admin: Database, db: Database) {
  const issuer = new Database("test", "issuer");
  const { sync, act, connect, run, freeze, command } = controlFixtures(admin, db);
  const user = async (verified = true) => {
    const f = await fixture(admin, issuer, verified);
    return { ...f, account: f.handle, pre: null, host: null, guest: null };
  };
  type User = Awaited<ReturnType<typeof user>>;
  const op = (a: User, action: PlanAction, p: PlanInput) => plan(db, a.account, action, p);
  const list = async (a: User, page = "0") => {
    const r = await op(a, "list", { page });
    assert.ok("kind" in r && r.kind === "agenda");
    return r;
  };
  const item = async (a: User) => {
    const first = (await list(a)).items[0];
    assert.ok(first);
    return first;
  };
  const link = async (a: User, x: Plan, recipient?: string) => {
    const issued = await op(a, recipient ? "target" : "publish", {
      ...change(x),
      ...(recipient ? { recipient } : {}),
    });
    assert.ok("kind" in issued && issued.kind === "issued" && issued.reference);
    return { ...issued, reference: issued.reference };
  };
  const join = (a: User, locator: string) =>
    instant(db, a, "join", { ...key(), locator }).then((x) => x.result);
  const bad = { error: "invalid_meeting" };
  const prepare = async (a: User, at = nextMinute() + 180000) => {
    const r = await op(a, "schedule", { ...key(), ...details(at) });
    assert.deepEqual(r, { kind: "updated" });
    return item(a);
  };
  const transaction = (a: User, action: PlanAction, p: PlanInput) => (c: Connection) =>
    executePlan(c, a.account, action, p);
  try {
    await t.test(
      "planner: an unobserved abandoned room stops blocking launch at contact expiry",
      async () => {
        const a = await user();
        const booking = await prepare(a);
        const old = await controlFixtures(admin, db).setup(a);
        const launch = transaction(a, "launch", change(booking));
        // A concurrent action owns the prior root. Do not wait out of order,
        // close it from a stale read or reserve the new slot prematurely.
        let contended: unknown;
        await admin.transaction(async (other) => {
          await other.query("SELECT id FROM tm.room WHERE public_ref=$1 FOR UPDATE", [old.room]);
          await freeze(booking.at, async (c) => {
            contended = await launch(c);
          });
        });
        assert.deepEqual(contended, { error: "stale" });
        // The previous host has not refreshed or run maintenance. Simulate a
        // final contact on either side of the server's exact 60-second cutoff.
        for (const gap of [59999, 60000]) {
          let outcome: unknown;
          let active: unknown;
          await freeze(booking.at, async (c) => {
            await c.query("UPDATE tm.room SET seen=$2, observed=$2 WHERE public_ref=$1", [
              old.room,
              booking.at - gap,
            ]);
            outcome = await launch(c);
            const { rows } = await c.query(
              "SELECT public_ref FROM tm.room WHERE creator=sha256(uuid_send($1::uuid)) AND closed_ms IS NULL AND started IS NOT NULL",
              [a.id],
            );
            active = rows;
          });
          assert.deepEqual(
            outcome,
            gap < 60000 ? { error: "occupied" } : { kind: "started", room: booking.id },
          );
          assert.deepEqual(active, [{ public_ref: gap < 60000 ? old.room : booking.id }]);
        }
      },
    );
    await t.test(
      "planner: exact origin, CSRF, bounded JSON, server identity and no-store",
      async () => {
        const { createApp } = await import("../../apps/api/src/app.ts");
        const { SessionHandle } = await import("../../apps/api/src/database/sessions.ts");
        const app = createApp({ port: 5164, environment: "test" });
        const origin = "http://127.0.0.1:5164";
        const a = await user();
        const cookie = `tm-local-account=${SessionHandle.parameter(a.account).toString("base64url")}`;
        const headers = { origin, host: origin.slice(7), cookie };
        try {
          const csrf = (await app.inject({ url: "/api/v1/auth/session", headers })).json().csrf;
          const post = (payload: Record<string, string>, extra: Record<string, string> = {}) =>
            app.inject({
              url: "/api/v1/meetings/plan/list",
              method: "POST",
              payload,
              headers: { ...headers, "x-csrf-token": csrf, ...extra },
            });
          assert.equal(
            (await post({ page: "0" }, { origin: "https://example.invalid" })).statusCode,
            403,
          );
          assert.equal((await post({ page: "0" }, { "x-csrf-token": "" })).statusCode, 403);
          assert.equal((await post({ page: "0", owner: "me" })).statusCode, 400);
          assert.equal((await post({ page: "1".repeat(2049) })).statusCode, 413);
          const result = await post({ page: "0" });
          assert.equal(result.statusCode, 200);
          assert.equal(result.headers["cache-control"], "no-store");
          assert.ok(!result.body.includes(a.email) && !result.body.includes(csrf));
          await sessions(db).logout(a.account);
          assert.equal((await post({ page: "0" })).statusCode, 401);
        } finally {
          await app.close();
        }
      },
    );
    await t.test("planner: measured schedule, issue, rotation and stale code denial", async () => {
      const a = await user(),
        b = await user();
      const samples: number[][] = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        assert.deepEqual(await op(a, "schedule", { ...key(), ...details(nextMinute() + 180000) }), {
          kind: "updated",
        });
        const created = performance.now();
        const x = await item(a);
        const read = performance.now();
        const general = await link(a, x);
        const issued = performance.now();
        const rotated = await op(a, "code", change({ ...x, version: general.version }));
        const end = performance.now();
        assert.ok(
          "kind" in rotated &&
            rotated.kind === "issued" &&
            rotated.code &&
            general.code &&
            rotated.code !== general.code,
        );
        samples.push([created - start, read - created, issued - read, end - issued]);
        if (!i) {
          assert.deepEqual(await join(b, general.code), bad);
          const stats = await sql(
            admin,
            "SELECT pg_column_size(q)+pg_column_size(s)+pg_column_size(m)+pg_column_size(d) AS bytes FROM tm.room q JOIN tm.share s ON s.room=q.id JOIN tm.member m ON m.room=q.id JOIN tm.device d ON d.room=q.id WHERE q.public_ref=$1",
            [x.id],
          );
          t.diagnostic(
            `planner room+share+member+device bytes ${stats[0]?.bytes}, agenda bytes ${Buffer.byteLength(JSON.stringify(await list(a)))}`,
          );
        }
        assert.deepEqual(await op(a, "cancel", change({ ...x, version: rotated.version })), {
          kind: "updated",
        });
      }
      t.diagnostic(
        `planner n=5 mean schedule/list/publish/code ms ${[0, 1, 2, 3].map((i) => (samples.reduce((s, x) => s + Number(x[i]), 0) / samples.length).toFixed(2)).join("/")}`,
      );
    });
    await t.test(
      "planner: role, exact session, template isolation, duplicate and paging bounds",
      async () => {
        const a = await user(),
          b = await user(false),
          other = await user();
        const payload = { ...key(), title: "Recruitment", zone: "UTC", time: "11:30" };
        assert.ok("error" in (await op(b, "save", payload)));
        await assert.rejects(sql(db, "SELECT * FROM tm.blueprint"), /database_42501/);
        const duplicate = await contend(
          admin,
          db,
          transaction(a, "save", payload),
          transaction(a, "save", payload),
        );
        assert.deepEqual(duplicate.first, { kind: "updated" });
        assert.deepEqual(duplicate.second, { error: "replayed" });
        const tpl = (await list(a)).templates[0];
        assert.ok(tpl);
        assert.ok("error" in (await op(other, "delete", change(tpl))));
        const edit = { ...payload, ...change(tpl), title: "Panel" };
        assert.deepEqual(await op(a, "edit", edit), { kind: "updated" });
        assert.deepEqual(await op(a, "delete", change(tpl)), { error: "stale" });
        await op(a, "delete", change({ ...tpl, version: 2 }));
        assert.equal((await list(a)).templates.length, 0);
        for (let i = 0; i < 16; i++)
          assert.deepEqual(await op(a, "save", { ...payload, ...key() }), { kind: "updated" });
        assert.deepEqual(await op(a, "save", { ...payload, ...key() }), { error: "limited" });
        for (let i = 1; i <= 11; i++)
          await op(a, "schedule", { ...key(), ...details(nextMinute() + i * 86400000) });
        const first = await list(a),
          second = await list(a, "1");
        assert.equal(first.items.length, 10);
        assert.equal(second.items.length, 1);
        assert.equal(new Set([...first.items, ...second.items].map((x) => x.id)).size, 11);
        assert.equal((await list(other)).items.length, 0);
        await erase(issuer, a);
        assert.equal(
          (await sql(admin, "SELECT * FROM tm.blueprint WHERE owner=$1", [a.id])).length,
          0,
        );
        assert.equal(
          (await sql(admin, "SELECT * FROM tm.member WHERE account=$1 AND state='owner'", [a.id]))
            .length,
          0,
        );
        assert.deepEqual(await op(a, "list", { page: "0" }), { error: "expired" });
      },
    );
    await t.test(
      "planner: conflicting writes, stale cancellation, replacement and rollback",
      async () => {
        const a = await user(),
          b = await user();
        const create = { ...key(), ...details(nextMinute() + 86400000) };
        const start = performance.now();
        const pair = await contend(
          admin,
          db,
          transaction(a, "schedule", create),
          transaction(a, "schedule", create),
        );
        assert.deepEqual(pair.first, { kind: "updated" });
        assert.deepEqual(pair.second, { error: "replayed" });
        const planTime = performance.now() - start;
        const x = await item(a);
        assert.ok("error" in (await op(b, "inspect", { id: x.id })));
        assert.ok("error" in (await op(b, "cancel", change(x))));
        const invitation = await link(a, x);
        assert.ok(!invitation.code);
        const updated = await item(a);
        assert.ok("error" in (await op(a, "launch", change(updated))));
        const edit = transaction(a, "reschedule", {
          ...change(updated),
          ...details(nextMinute() + 172800000),
        });
        const result = await contend(admin, db, edit, transaction(a, "cancel", change(updated)));
        assert.deepEqual(result.first, { kind: "updated" });
        assert.deepEqual(result.second, { error: "stale" });
        const moved = await item(a);
        assert.equal(moved.scope, "none");
        const cancel = transaction(a, "cancel", change(moved));
        const undo = await contend(
          admin,
          db,
          cancel,
          transaction(a, "inspect", { id: moved.id }),
          true,
        );
        assert.ok("kind" in undo.second && undo.second.kind === "detail");
        assert.deepEqual(await op(a, "cancel", change(moved)), { kind: "updated" });
        assert.equal((await list(a)).items.length, 0);
        assert.deepEqual(await join(b, invitation.reference), bad);
        assert.deepEqual(
          await sql(admin, "SELECT title,zone FROM tm.room WHERE public_ref=$1", [x.id]),
          [{ title: null, zone: null }],
        );
        t.diagnostic(
          `planner duplicate create wall ms ${planTime.toFixed(1)} edit/cancel wait ms ${result.elapsed.toFixed(1)}`,
        );
      },
    );
    await t.test(
      "planner: lobby and start boundaries, general code, cancellation and stale grants",
      async () => {
        const a = await user(),
          b = await user();
        const x = await prepare(a);
        const grant = await link(a, x);
        assert.ok(grant.code && grant.codeUntil && grant.codeUntil <= Date.now() + 600000);
        const old = await item(a);
        assert.equal(old.phase, "lobby");
        assert.ok(
          "error" in (await op(a, "reschedule", { ...change(old), ...details(x.at + 600000) })),
        );
        const waiting = await join(b, grant.code);
        assert.ok("kind" in waiting && waiting.kind === "pending");
        assert.equal((await sync(b, x.id)).count, 0);
        const replacement = await link(a, old);
        assert.deepEqual(await join(b, grant.reference), bad);
        assert.ok("kind" in (await run(b, "sync", { room: x.id })));
        const s = await item(a);
        const launch = transaction(a, "launch", change(s));
        await freeze(x.at - 1, async (c) => {
          assert.deepEqual(await launch(c), { error: "invalid_time" });
        });
        await freeze(x.at, async (c) => {
          assert.deepEqual(await launch(c), { kind: "started", room: x.id });
          const live = snapshot(await command(a, "sync", { room: x.id })(c));
          assert.equal(live.count, 1);
          assert.equal(live.deadline, x.at + 2400000);
        });
        await freeze(x.at + 899999, async (c) => {
          assert.deepEqual(await launch(c), { kind: "started", room: x.id });
        });
        await freeze(x.at + 900000, async (c) => {
          assert.ok("error" in (await launch(c)));
        });
        const anonymous = await controlFixtures(admin, db).guest(replacement.reference);
        assert.equal((await sync(anonymous, x.id)).status, "waiting");
        assert.deepEqual(await op(a, "cancel", change(s)), { kind: "updated" });
        const ended = await run(anonymous, "sync", { room: x.id });
        assert.ok("kind" in ended && ended.kind === "terminal");
      },
    );
    await t.test(
      "planner: targeted single use, wrong recipient, guest, duplicate and independent devices",
      async () => {
        const a = await user(),
          b = await user(),
          wrong = await user();
        const x = await prepare(a);
        const grant = await link(a, x, b.email);
        assert.equal(grant.codeUntil, null);
        assert.ok(!grant.code);
        assert.deepEqual(await join(wrong, grant.reference), bad);
        const { SessionHandle } = await import("../../apps/api/src/database/sessions.ts");
        assert.deepEqual(
          await run(
            { pre: SessionHandle.create(), account: null, host: null, guest: null },
            "guest",
            { ...key(), locator: grant.reference, name: "X" },
          ),
          bad,
        );
        const both = await Promise.all([join(b, grant.reference), join(b, grant.reference)]);
        assert.ok(both.every((x) => "kind" in x && x.kind === "pending"));
        assert.deepEqual(
          await sql(
            admin,
            "SELECT uses FROM tm.share WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1)",
            [x.id],
          ),
          [{ uses: 1 }],
        );
        const pending = await sync(b, x.id);
        const { login } = await import("../../apps/api/src/database/accounts.ts");
        const other = await login(issuer, b.email, b.password);
        assert.ok(other);
        assert.deepEqual(await join({ ...b, account: other.handle }, grant.reference), bad);
        const withdrawn = await run(b, "withdraw", {
          ...key(),
          room: x.id,
          revision: String(pending.revision),
          version: String(pending.version),
        });
        assert.ok("kind" in withdrawn && withdrawn.kind === "terminal");
        assert.deepEqual(await join(b, grant.reference), bad);
        const next = await link(a, await item(a), b.email);
        const fresh = await login(issuer, b.email, b.password);
        assert.ok(fresh);
        const caller = { ...b, account: fresh.handle };
        assert.ok("kind" in (await join(caller, next.reference)));
        await op(a, "unpublish", change(await item(a)));
        assert.equal(
          (
            await sql(
              admin,
              "SELECT FROM tm.share WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1) AND (NOT revoked OR link_digest IS NOT NULL OR recipient IS NOT NULL)",
              [x.id],
            )
          ).length,
          0,
        );
        const gone = await run(caller, "sync", { room: x.id });
        assert.ok("kind" in gone && gone.kind === "terminal");
        await sessions(db).logout(a.account);
        assert.deepEqual(await op(a, "list", { page: "0" }), { error: "expired" });
      },
    );
    await t.test(
      "planner: lobby equality, code cutoff, single launch winner and real admission",
      async () => {
        const a = await user(),
          b = await user();
        const stamp = nextMinute() + 660000;
        const x = await prepare(a, stamp);
        const early = await link(a, x);
        assert.ok(!early.code);
        const { SessionHandle } = await import("../../apps/api/src/database/sessions.ts");
        const guest = { pre: SessionHandle.create(), guest: null, host: null, account: null };
        const enter = (locator: string) =>
          command(guest, "guest", { ...key(), name: "अमन", locator });
        await freeze(stamp - 600001, async (c) => {
          assert.deepEqual(await enter(early.reference)(c), bad);
        });
        await freeze(stamp - 600000, async (c) => {
          assert.equal("kind" in (await enter(early.reference)(c)), true);
        });
        const ready = await prepare(b);
        const general = await link(b, ready);
        assert.ok(general.codeUntil && general.code);
        const code = general.code;
        await freeze(general.codeUntil, async (c) => {
          assert.deepEqual(await enter(code)(c), bad);
        });
        // Backdate one synthetic booking inside a transaction. Other clients never
        // see a modified clock. Both competing starts use the ordinary server clock.
        const host = await user();
        const now = nextMinute() - 180000;
        await admin.transaction(async (c) => {
          const original = (
            await c.query("SELECT pg_get_functiondef('tm.now_ms()'::regprocedure) AS definition")
          ).rows[0].definition;
          await c.query(
            "UPDATE tm.account_session SET issued=$2,activity=$2,observed=$2 WHERE account=$1",
            [host.id, now],
          );
          await c.query(
            `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${now}::bigint'`,
          );
          const booked = await executePlan(c, host.account, "schedule", {
            ...key(),
            ...details(now + 60000),
          });
          await c.query(original);
          assert.deepEqual(booked, { kind: "updated" });
        });
        const due = await item(host);
        const shared = await link(host, due);
        assert.ok("kind" in (await join(a, shared.reference)));
        const before = await item(host);
        const launch = () => transaction(host, "launch", change(before));
        const result = await contend(admin, db, launch(), launch());
        assert.ok(result.first && "kind" in result.first && result.first.kind === "started");
        assert.ok("error" in result.second);
        const started = await sync(host, due.id);
        assert.equal(started.audience, "general");
        assert.equal((await sync(a, due.id)).audience, undefined);
        assert.equal(started.count, 1);
        assert.ok(started.continuity);
        await act(host, "all", started);
        const admitted = await connect(a, due.id);
        assert.equal(admitted.count, 2);
        assert.equal(admitted.deadline, started.deadline);
        const { mutation } = await import("./control.ts");
        const grouped = snapshot(
          await run(host, "group-create", { ...mutation(await sync(host, due.id)), name: "Group" }),
        );
        assert.equal(grouped.groups?.length, 1);
        t.diagnostic(`planner competing launch barrier ms ${result.elapsed.toFixed(2)}`);
      },
    );
  } finally {
    await issuer.close();
  }
}
