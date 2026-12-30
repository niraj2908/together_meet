import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Control, ControlBody, Snapshot } from "../../packages/contracts/src/index.ts";
import { control, executeControl, type Caller } from "../../apps/api/src/database/control.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import { Database, type Connection } from "../../apps/api/src/database/pool.ts";
import {
  SessionHandle,
  sessions,
  invalidateOn,
  renewOn,
} from "../../apps/api/src/database/sessions.ts";
import { resetPassword } from "../../apps/api/src/recovery.ts";
import { verify } from "../../apps/api/src/database/accounts.ts";
import { controlFixtures, mutation, person, snapshot } from "./control.ts";
import { contend, sql } from "./fixtures.ts";
import { fixture, erase, issue } from "./lifecycle.ts";

function response(s: Snapshot) {
  assert.ok(s.transfer);
  return { ...mutation(s), transfer: s.transfer.id };
}
const key = () => ({ key: randomUUID() });
const command = (a: Caller, op: Control, body: ControlBody) => async (c: Connection) =>
  (await executeControl(c, a, op, body)).result;

export async function transferTests(t: TestContext) {
  const admin = new Database("test", "operator"),
    issuer = new Database("test", "issuer"),
    db = new Database("test");
  const user = async () => {
    const f = await fixture(admin, issuer);
    return { ...f, account: f.handle, pre: null, guest: null, host: null };
  };
  const run = async (a: Caller, op: Control, body: ControlBody) =>
    (await control(db, a, op, body)).result;
  const sync = async (a: Caller, room: string) => snapshot(await run(a, "sync", { room }));
  const act = async (a: Caller, op: Control, body: ControlBody) => snapshot(await run(a, op, body));
  const owners = async (s: Snapshot) => {
    const rows = await sql(
      admin,
      `SELECT m.alias FROM tm.member m JOIN tm.room q ON q.id=m.room
      WHERE q.public_ref=$1 AND q.state='active' AND m.role='host' AND m.person=q.host
        AND q.creator=sha256(uuid_send(m.account)) AND q.deadline=$2 AND q.deadline=q.started+2400000`,
      [s.room, s.deadline],
    );
    assert.deepEqual(rows, [{ alias: s.self }]);
    assert.equal(s.people.filter((p) => p.role === "host").length, 1);
  };
  const promote = async (a: Caller, b: Caller, room: string) => {
    const host = await sync(a, room),
      personB = await sync(b, room);
    const body = mutation(host, person(host, personB.self));
    assert.ok("error" in (await run(a, "transfer-offer", body)));
    await act(a, "offer", body);
    const invitation = await sync(b, room);
    assert.ok(invitation.offer);
    const co = await act(b, "accept", mutation(invitation));
    assert.equal(co.role, "coHost");
    return co;
  };
  const setup = async () => {
    const a = await user(),
      b = await user(),
      request = key();
    const created = (await instant(db, a, "create", request)).result;
    assert.ok("kind" in created && created.kind === "host");
    const { room } = created;
    const started = (await instant(db, a, "start", { room, version: String(created.version) }))
      .result;
    assert.ok("version" in started);
    const link = (await instant(db, a, "invite", { room, version: String(started.version) }))
      .result;
    assert.ok("reference" in link);
    const pending = (await instant(db, b, "join", { locator: link.reference, ...key() })).result;
    assert.ok("kind" in pending && pending.kind === "pending");
    await act(a, "all", mutation(await sync(a, room)));
    const grant = await act(b, "redeem", mutation(await sync(b, room)));
    await act(b, "connect", mutation(grant));
    const co = await promote(a, b, room);
    return { a, b, room, co, request, locator: link.reference };
  };
  const offer = async (a: Caller, b: Caller, co: Snapshot) => {
    const s = await sync(a, co.room);
    const target = person(s, co.self);
    assert.ok(target.eligible);
    const body = mutation(s, target);
    const host = await act(a, "transfer-offer", body);
    const recipient = await sync(b, s.room);
    assert.ok(host.transfer && recipient.transfer);
    assert.equal(host.transfer.id, recipient.transfer.id);
    assert.equal(host.transfer.peer, co.self);
    assert.equal(recipient.transfer.peer, host.self);
    assert.ok(host.transfer.until <= host.now + 60000);
    return { body, host, recipient };
  };
  const end = async (a: Caller, s: Snapshot) =>
    (await instant(db, a, "end", { room: s.room, version: String(s.version) })).result;
  try {
    await t.test(
      "transfer tables, internal helpers and superseded entry points are private",
      async () => {
        for (const role of [db, issuer]) {
          for (const query of [
            "SELECT * FROM tm.host_transfer",
            "SELECT * FROM tm.creation_fence",
            "SELECT tm.transfer_owner(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
            "SELECT tm.peer_control(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
            "SELECT tm.original_instant(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
          ])
            await assert.rejects(sql(role, query), /database_42501/);
        }
      },
    );
    await t.test(
      "transfer at capacity rotates both authority epochs, preserves one owner and supports transfer back",
      async (t) => {
        const { a, b, room, co, request } = await setup();
        await admin.transaction(async (c) => {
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
        const { body, host, recipient } = await offer(a, b, co);
        assert.equal(host.count, 100);
        assert.equal((await act(a, "transfer-offer", body)).transfer?.id, host.transfer?.id);
        assert.ok(
          "error" in
            (await run(a, "transfer-offer", { ...body, ...key(), version: String(host.version) })),
        );
        const epochs = async () =>
          (
            await sql(
              admin,
              `SELECT d.epoch FROM tm.member m JOIN tm.device d
        ON d.room=m.room AND d.id=m.device AND d.epoch=m.device_epoch
        WHERE m.alias IN ($1,$2) ORDER BY m.alias`,
              [host.self, co.self],
            )
          ).map((r) => r.epoch);
        const previous = await epochs();
        assert.equal(previous.length, 2);
        const acceptance = response(recipient);
        const start = performance.now();
        const next = await act(b, "transfer-accept", acceptance);
        t.diagnostic(`transfer at 100 seats ms ${(performance.now() - start).toFixed(2)}`);
        assert.equal(next.count, 100);
        assert.equal(next.role, "host");
        assert.equal(next.deadline, host.deadline);
        assert.equal(next.codeUntil, host.codeUntil);
        assert.deepEqual(
          await epochs(),
          previous.map((x) => x + 1),
        );
        await owners(next);
        const previousHost = snapshot(await run(a, "restore", { scope: "host" }));
        assert.equal(previousHost.role, "participant");
        assert.equal(previousHost.codeUntil, null);
        assert.equal(previousHost.self, host.self);
        assert.ok(!previousHost.transfer && !next.transfer);
        assert.ok("error" in (await run(b, "transfer-accept", acceptance)));
        for (const op of ["lock", "all"] as const) {
          assert.ok("error" in (await run(a, op, mutation(host))));
          assert.ok("error" in (await run(a, op, mutation(previousHost))));
        }
        assert.ok("error" in (await end(a, next)));
        assert.ok("error" in (await instant(db, a, "create", request)).result);
        const share = { room, version: String(next.version) };
        assert.ok("error" in (await instant(db, a, "revoke", share)).result);
        assert.ok("version" in (await instant(db, b, "revoke", share)).result);
        const reverse = await offer(b, a, await promote(b, a, room));
        const back = await act(a, "transfer-accept", response(reverse.recipient));
        await owners(back);
        assert.equal(back.count, 100);
        assert.equal(back.deadline, host.deadline);
        const left = await run(b, "leave", mutation(await sync(b, room)));
        assert.deepEqual(left, { kind: "terminal", reason: "left" });
        const locked = await act(a, "lock", mutation(back));
        assert.equal(locked.count, 99);
        assert.ok(locked.locked);
        assert.deepEqual(await end(a, locked), { kind: "closed" });
      },
    );
    await t.test(
      "private offers require the correct room, two live password sessions and separate acceptance",
      async () => {
        const { a, b, room, co, locator } = await setup();
        const { body, host, recipient } = await offer(a, b, co);
        const accept = response(recipient);
        const browser = { pre: SessionHandle.create(), account: null, guest: null, host: null };
        const guest = await control(db, browser, "guest", { ...key(), locator, name: "Guest" });
        assert.ok(guest.issued);
        const attendee = { ...browser, guest: guest.issued };
        assert.ok(!(await sync(attendee, room)).transfer);
        assert.ok("error" in (await run(attendee, "transfer-accept", accept)));
        assert.ok("error" in (await run(a, "transfer-accept", accept)));
        assert.ok("error" in (await run(b, "transfer-cancel", response(host))));
        assert.ok("error" in (await run(b, "transfer-offer", body)));
        assert.ok(
          "error" in (await run(b, "transfer-accept", { ...accept, room: "R".repeat(32) })),
        );
        assert.ok(
          "error" in (await run(b, "transfer-accept", { ...accept, transfer: randomUUID() })),
        );
        const declined = await act(b, "transfer-decline", accept);
        assert.ok(!declined.transfer);
        assert.equal(declined.role, "coHost");
        const fresh = await offer(a, b, co);
        assert.ok(
          "error" in
            (await run(b, "transfer-accept", { ...accept, version: String(fresh.host.version) })),
        );
        await act(a, "transfer-cancel", response(fresh.host));
        for (const subject of [a, b]) {
          for (const flag of ["via_passkey", "federated"]) {
            await sql(admin, `UPDATE tm.account_session SET ${flag}=true WHERE account=$1`, [
              subject.id,
            ]);
            const owner = await sync(a, room);
            const target = person(owner, co.self);
            assert.ok(!target.eligible);
            assert.ok("error" in (await run(a, "transfer-offer", mutation(owner, target))));
            await sql(admin, `UPDATE tm.account_session SET ${flag}=false WHERE account=$1`, [
              subject.id,
            ]);
          }
        }
        const x = await offer(a, b, co);
        await sql(
          admin,
          "UPDATE tm.account_session SET issued=tm.now_ms()-300000 WHERE account=$1",
          [a.id],
        );
        assert.ok("error" in (await run(b, "transfer-accept", response(x.recipient))));
        assert.ok(!(await sync(b, room)).transfer);
        await owners(await sync(a, room));
      },
    );
    await t.test("transfer: stale quota clears on authorized co-host contact", async () => {
      const { a, b, co, room } = await setup();
      const fixtures = controlFixtures(admin, db);
      const prior = await fixtures.setup(b);
      await sync(b, room);
      assert.ok(!person(await sync(a, room), co.self).eligible);
      const at = Date.now() + 61000;
      let eligible = false,
        offered = false;
      await fixtures.freeze(at, async (c) => {
        // Keep only the handoff room live, without ever polling the old one.
        await c.query(
          "UPDATE tm.member SET contact=$2 WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1) AND state='connected'",
          [room, at - 1000],
        );
        await c.query("UPDATE tm.room SET seen=$2, observed=$2 WHERE public_ref=$1", [room, at]);
        await command(b, "sync", { room })(c);
        const s = snapshot(await command(a, "sync", { room })(c));
        const target = person(s, co.self);
        eligible = target.eligible;
        const pending = await command(a, "transfer-offer", mutation(s, target))(c);
        offered = "kind" in pending && pending.kind === "snapshot" && !!pending.transfer;
      });
      assert.ok(eligible && offered);
      assert.equal((await sync(b, prior.room)).role, "host", "rolled back observation");
    });
    await t.test(
      "transfer respects another live room, co-host isolation and invitation rotation",
      async () => {
        const { a, b, room, co, locator } = await setup();
        const other = await user();
        const joined = (await instant(db, other, "join", { locator, ...key() })).result;
        assert.ok("kind" in joined && joined.kind === "pending");
        await act(a, "all", mutation(await sync(a, room)));
        const grant = await act(other, "redeem", mutation(await sync(other, room)));
        await act(other, "connect", mutation(grant));
        const third = await promote(a, other, room);
        const x = await offer(a, b, co);
        const uninvolved = await sync(other, room);
        assert.ok(!uninvolved.transfer && uninvolved.role === "coHost");
        assert.ok(
          "error" in
            (await run(other, "transfer-accept", {
              ...response(x.recipient),
              revision: String(third.revision),
            })),
        );
        const rotated = (await instant(db, a, "invite", { room, version: String(x.host.version) }))
          .result;
        assert.ok("reference" in rotated);
        assert.ok("error" in (await run(b, "transfer-accept", response(x.recipient))));
        const y = await offer(a, b, co);
        const own = (await instant(db, b, "create", key())).result;
        assert.ok("kind" in own && own.kind === "host");
        assert.ok("error" in (await run(b, "transfer-accept", response(y.recipient))));
        await act(a, "transfer-cancel", response(y.host));
        assert.ok(!person(await sync(a, room), co.self).eligible);
        const next = await offer(a, other, third);
        const now = await act(other, "transfer-accept", response(next.recipient));
        assert.equal(now.count, 3);
        assert.equal(person(now, co.self).role, "coHost");
        await owners(now);
      },
    );
    await t.test(
      "transfer expiry at equality, interrupted commit and requeued grants",
      async () => {
        const { a, b, co, room, locator } = await setup();
        const browser = { pre: SessionHandle.create(), account: null, guest: null, host: null };
        const guest = await control(db, browser, "guest", { ...key(), locator, name: "Guest" });
        assert.ok(guest.issued);
        const attendee = { ...browser, guest: guest.issued };
        const w = await sync(attendee, room);
        const s = await sync(a, room);
        await act(a, "admit", mutation(s, person(s, w.self)));
        const x = await offer(a, b, co);
        const transfer = x.host.transfer;
        assert.ok(transfer);
        const confirm = command(b, "transfer-accept", response(x.recipient));
        // Move the database clock only inside a rolled-back operator fixture.
        await assert.rejects(
          admin.transaction(async (c) => {
            const result = await confirm(c);
            if (!("kind" in result && result.kind === "snapshot" && result.role === "host"))
              throw Error();
            await c.query(
              `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${transfer.until}::bigint'`,
            );
            await c.query("SET CONSTRAINTS ALL IMMEDIATE");
          }),
          /database_TM001/,
        );
        await owners(await sync(a, room));
        assert.equal((await sync(attendee, room)).status, "approved");
        await sql(
          admin,
          "UPDATE tm.host_transfer SET issued=issued-1, expires=tm.now_ms() WHERE id=$1",
          [transfer.id],
        );
        assert.ok("error" in (await run(b, "transfer-accept", response(x.recipient))));
        assert.ok(!(await sync(a, room)).transfer);
        const y = await offer(a, b, co);
        assert.ok("error" in (await run(b, "transfer-accept", response(x.recipient))));
        const next = await act(b, "transfer-accept", response(y.recipient));
        await owners(next);
        assert.equal((await sync(attendee, room)).status, "waiting");
        assert.equal(next.count, 2);
      },
    );
    await t.test(
      "competing acceptances serialize across a real rollback and one commit",
      async (t) => {
        const { a, b, co, room } = await setup();
        const { host, recipient } = await offer(a, b, co);
        const body = response(recipient);
        const accept = command(b, "transfer-accept", body);
        let busy = 0;
        const compete = async (c: Connection) => {
          busy = Math.max(busy, db.busy);
          return command(b, "transfer-accept", { ...body, ...key() })(c);
        };
        // An independent reader still sees exactly the original committed owner.
        const held = async (c: Connection) => {
          const result = await accept(c);
          await owners(host);
          return result;
        };
        const rollback = await contend(admin, db, held, compete, true);
        const next = snapshot(rollback.second);
        await owners(next);
        const reverse = await offer(b, a, await promote(b, a, room));
        const again = command(a, "transfer-accept", response(reverse.recipient));
        const race = await contend(admin, db, again, again);
        assert.ok(race.first);
        await owners(snapshot(race.first));
        assert.ok("error" in race.second);
        assert.equal((await sync(b, room)).role, "participant");
        assert.equal(db.busy, 0);
        t.diagnostic(
          `transfer blocked rollback and simultaneous accept ms ${rollback.elapsed.toFixed(2)}, ${race.elapsed.toFixed(2)}. Runtime checked out ${busy}, after ${db.busy}`,
        );
      },
    );
    await t.test(
      "transfer loses to cancellation, disconnect, locking, removal, rotation, end and account invalidation",
      async (t) => {
        const waits: number[] = [];
        for (const op of [
          "transfer-cancel",
          "transfer-decline",
          "disconnect",
          "target-away",
          "lock",
          "demote",
          "remove",
          "renew",
          "end",
          "logout",
          "delete",
        ] as const) {
          const { a, b, co, room } = await setup();
          const { host, recipient } = await offer(a, b, co);
          const accept = command(b, "transfer-accept", response(recipient));
          const verifier = op === "delete" ? await verify(issuer, a.email, a.password) : null;
          const first = async (c: Connection) => {
            if (op === "logout") return invalidateOn(c, a.handle, "logout");
            if (op === "renew") return !!(await renewOn(c, a.handle));
            if (op === "delete")
              return (
                (
                  await c.query("SELECT tm.delete_account($1,$2) AS ok", [
                    SessionHandle.parameter(a.handle),
                    verifier,
                  ])
                ).rows[0].ok === true
              );
            if (op === "end")
              return (
                (
                  await c.query(
                    "SELECT tm.instant('end',$1,NULL,NULL,$2,NULL,$3,NULL,NULL)->>'kind' AS kind",
                    [SessionHandle.parameter(a.handle), room, host.version],
                  )
                ).rows[0].kind === "closed"
              );
            if (op === "remove" || op === "demote") {
              const s = snapshot(
                await command(a, "demote", mutation(host, person(host, co.self)))(c),
              );
              if (op === "remove")
                await command(a, "remove", mutation(s, person(s, co.self)))(c).then(snapshot);
              return true;
            }
            const result =
              op === "target-away"
                ? await command(b, "disconnect", mutation(recipient))(c)
                : op === "transfer-decline"
                  ? await command(b, op, response(recipient))(c)
                  : await command(
                      a,
                      op,
                      op === "transfer-cancel" ? response(host) : mutation(host),
                    )(c);
            return "kind" in result && result.kind === "snapshot";
          };
          const race = await contend(admin, op === "delete" ? [issuer, db] : db, first, accept);
          assert.equal(race.first, true, op);
          assert.ok("error" in race.second, op);
          waits.push(race.elapsed);
          assert.deepEqual(
            await sql(
              admin,
              "SELECT host=m.person AS unchanged FROM tm.room q JOIN tm.member m ON m.room=q.id AND m.alias=$2 WHERE q.public_ref=$1",
              [room, host.self],
            ),
            [{ unchanged: true }],
          );
          if (op === "lock") {
            const locked = await sync(a, room);
            assert.ok(locked.locked && !locked.transfer);
            const unlocked = await act(a, "unlock", mutation(locked));
            assert.ok(!unlocked.transfer);
          }
          if (op === "disconnect" || op === "target-away") {
            if (op === "target-away") await act(b, "resume", mutation(await sync(b, room)));
            const restored = await sync(a, room);
            assert.ok(restored.present && !restored.transfer);
            assert.ok("error" in (await run(b, "transfer-accept", response(recipient))));
          }
        }
        t.diagnostic(
          `transfer ${waits.length} competing commits ms ${waits.map((n) => n.toFixed(2)).join(", ")}`,
        );
      },
    );
    await t.test(
      "committed handoff survives former owner logout, password reset or deletion, not current owner revocation",
      async (t) => {
        const times: number[] = [];
        for (const op of ["logout", "reset", "delete"] as const) {
          const { a, b, co, room } = await setup();
          const { recipient } = await offer(a, b, co);
          const start = performance.now();
          const next = await act(b, "transfer-accept", response(recipient));
          times.push(performance.now() - start);
          if (op === "delete") assert.equal(await erase(issuer, a), "updated");
          else if (op === "reset")
            assert.equal(
              await resetPassword(issuer, a.email, await issue(issuer, a.email), randomUUID()),
              "updated",
            );
          else assert.ok(await sessions(db).logout(a.handle));
          assert.equal(await sessions(db).lookup(a.handle), null);
          const current = await sync(b, room);
          assert.equal(current.count, 1);
          assert.equal(current.deadline, next.deadline);
          await owners(current);
          const locked = await act(b, "lock", mutation(current));
          assert.ok(locked.locked);
          if (op === "delete") {
            assert.ok(await sessions(db).logout(b.handle));
            assert.equal(
              (
                await sql(
                  admin,
                  "SELECT closed_ms IS NOT NULL AS closed FROM tm.room WHERE public_ref=$1",
                  [room],
                )
              )[0].closed,
              true,
            );
          } else assert.deepEqual(await end(b, locked), { kind: "closed" });
        }
        t.diagnostic(`transfer two seats ms ${times.map((n) => n.toFixed(2)).join(", ")}`);
      },
    );
    assert.equal(admin.busy + db.busy + issuer.busy, 0);
  } finally {
    await Promise.all([admin.close(), issuer.close(), db.close()]);
  }
}
