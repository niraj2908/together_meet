import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Snapshot } from "../../packages/contracts/src/index.ts";
import { Database, type Connection } from "../../apps/api/src/database/pool.ts";
import { verify } from "../../apps/api/src/database/accounts.ts";
import { renewMeeting, renewMeetingOn } from "../../apps/api/src/database/continuity.ts";
import { invalidateOn, sessions, SessionHandle } from "../../apps/api/src/database/sessions.ts";
import { createApp } from "../../apps/api/src/app.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import { controlFixtures, mutation, person, snapshot } from "./control.ts";
import { fixture } from "./lifecycle.ts";
import { contend, sql } from "./fixtures.ts";

const request = (s: Snapshot, currentPassword?: string) => ({
  room: s.room,
  self: s.self,
  revision: String(s.revision),
  version: String(s.version),
  ...(currentPassword ? { currentPassword } : {}),
});

export async function continuityTests(t: TestContext, admin: Database, db: Database) {
  const issuer = new Database("test", "issuer");
  const { sync, setup, act, connect, run, command, freeze } = controlFixtures(admin, db);
  const user = async () => {
    const f = await fixture(admin, issuer);
    return { ...f, account: f.handle, pre: null, guest: null, host: null };
  };
  const age = async (id: string, elapsed = 310000) => {
    await sql(
      admin,
      "UPDATE tm.account_session SET issued=issued-$2::bigint,activity=activity-$2::bigint WHERE account=$1",
      [id, elapsed],
    );
    await sql(
      admin,
      "UPDATE tm.device SET expires=expires WHERE account_session IN (SELECT id FROM tm.account_session WHERE account=$1)",
      [id],
    );
  };
  const proof = (a: Awaited<ReturnType<typeof user>>, s: Snapshot, password = a.password) =>
    renewMeeting(issuer, a.account, null, request(s, password), () => true);
  try {
    // Use the HTTP issuer pool before the contention cases occupy both fixture slots.
    await t.test(
      "continuity: exact origin and rotating CSRF, one HTTP winner and no secret in JSON",
      async () => {
        const a = await user();
        await age(a.id, 1560000);
        const { room } = await setup(a);
        const base = await sync(a, room);
        const app = createApp({ environment: "test", port: 5164 });
        const host = "127.0.0.1:5164",
          origin = `http://${host}`;
        const bytes = SessionHandle.parameter(a.account).toString("base64url");
        const cookie = `tm-local-account=${bytes}`;
        try {
          const headers = { host, origin, cookie };
          const csrf: string = (await app.inject({ url: "/api/v1/auth/session", headers })).json()
            .csrf;
          const post = (payload: Record<string, string>, extra: Record<string, string> = {}) =>
            app.inject({
              url: "/api/v1/auth/meeting-renew",
              method: "POST",
              headers: { ...headers, "x-csrf-token": csrf, ...extra },
              payload,
            });
          const body = request(base);
          assert.equal((await post(body, { origin: "https://example.invalid" })).statusCode, 403);
          assert.equal((await post(body, { "x-csrf-token": "" })).statusCode, 403);
          assert.equal((await post({ ...body, role: "host" })).statusCode, 400);
          assert.equal((await post(request(base, randomUUID()))).statusCode, 401);
          const start = performance.now();
          const responses = await Promise.all([post(body), post(body)]);
          const elapsed = performance.now() - start;
          const ok = responses.filter((r) => r.statusCode === 200);
          assert.equal(ok.length, 1);
          const winner = ok[0];
          assert.ok(
            winner && winner.headers["cache-control"] === "no-store" && winner.json().csrf !== csrf,
          );
          const sid = winner.cookies.find((x) => x.name === "tm-local-account");
          assert.ok(sid?.httpOnly && sid.value !== bytes && !winner.body.includes(sid.value));
          for (const r of responses) {
            assert.ok(
              !r.body.includes(bytes) && !r.body.includes(csrf) && !r.body.includes(a.password),
            );
            if (r !== winner) {
              assert.ok(!r.headers["set-cookie"]);
              assert.ok([401, 403, 409].includes(r.statusCode), String(r.statusCode));
            }
          }
          assert.equal((await post(body)).statusCode, 403);
          const next = SessionHandle.parse(sid.value);
          assert.ok(next);
          const renewed = await sync({ ...a, account: next }, room);
          assert.equal(renewed.self, base.self);
          assert.equal(renewed.continuity?.proofUntil, base.continuity?.proofUntil);
          const startSingle = performance.now();
          const again = await post(request(renewed, a.password), {
            cookie: `tm-local-account=${sid.value}`,
            "x-csrf-token": winner.json().csrf,
          });
          assert.equal(again.statusCode, 200);
          t.diagnostic(
            `continuity HTTP race ms ${elapsed.toFixed(1)} proof ms ${(performance.now() - startSingle).toFixed(1)} response bytes ${Buffer.byteLength(again.body)}`,
          );
        } finally {
          await app.close();
        }
      },
    );
    await t.test(
      "continuity: 40-minute host timeline with explicit idle rotation and hard room expiry",
      async () => {
        const { host, room } = await setup();
        const initial = await sync(host, room);
        assert.equal(
          await issuer.transaction((c) =>
            renewMeetingOn(c, host.account, null, request(initial), null),
          ),
          null,
        );
        const start = await sync(host, room);
        const idle = start.continuity?.renewBy;
        assert.ok(idle && idle < start.deadline);
        await freeze(start.now, async (c) => {
          await c.query("SET CONSTRAINTS ALL IMMEDIATE");
          await c.query(
            `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$ SELECT current_setting('test.clock')::bigint $$`,
          );
          const clock = (ms: number) =>
            c.query("SELECT set_config('test.clock',$1,true)", [String(ms)]);
          let actor = host;
          const see = () => command(actor, "sync", { room })(c);
          let ticks = 0;
          for (let ms = start.now; ms < start.deadline; ms += 15000) {
            await clock(ms);
            const s = snapshot(await see());
            assert.equal(s.self, start.self);
            assert.equal(s.role, "host");
            assert.equal(s.deadline, start.deadline);
            assert.equal(s.count, 1);
            ticks++;
            if (actor === host && ms >= idle - 300000) {
              assert.equal(s.until, idle);
              const next = await renewMeetingOn(c, host.account, null, request(s), null);
              assert.ok(next);
              assert.ok("error" in (await see()));
              actor = { ...host, account: next.handle };
              const fresh = snapshot(await see());
              assert.equal(fresh.until, start.deadline);
              assert.equal(fresh.continuity?.proofUntil, start.continuity?.proofUntil);
              assert.equal(fresh.continuity?.renewBy, null);
            }
          }
          assert.equal(ticks, 160);
          await clock(start.deadline - 1);
          assert.equal(snapshot(await see()).until, start.deadline);
          await clock(start.deadline);
          assert.deepEqual(await see(), { kind: "terminal", reason: "expired" });
        });
        assert.equal((await sync(host, room)).until, idle);
        await freeze(idle, async (c) => {
          assert.equal(await renewMeetingOn(c, host.account, null, request(start), null), null);
        });
      },
    );
    await t.test(
      "continuity: proof stays local, holds the same breakout device and permits fresh two-party transfer",
      async () => {
        const a = await user(),
          b = await user();
        await age(a.id);
        await age(b.id);
        const { room, locator } = await setup(a);
        await instant(db, b, "join", { key: randomUUID(), locator });
        await act(a, "all", await sync(a, room));
        const peer = await connect(b, room);
        const h = snapshot(
          await run(a, "group-create", { ...mutation(await sync(a, room)), name: "Review" }),
        );
        const group = h.groups?.[0]?.id;
        assert.ok(group);
        assert.equal(person(h, peer.self).eligible, false);
        await run(a, "group-assign", { ...mutation(h, person(h, peer.self)), group });
        const inside = snapshot(
          await run(b, "group-enter", { ...mutation(await sync(b, room)), group }),
        );
        assert.ok(inside.placement?.inside);
        assert.equal(await proof(a, inside), "invalid_proof");
        assert.equal(await proof(b, peer), "invalid_proof");
        assert.equal(await proof(b, inside, randomUUID()), "invalid_credentials");
        const before = await sessions(db).lookup(b.account);
        assert.ok(before && !before.fresh);
        const times = [];
        for (const actor of [b, a]) {
          const base = await sync(actor, room);
          const start = performance.now();
          const next = await proof(actor, base);
          times.push((performance.now() - start).toFixed(1));
          assert.ok(typeof next !== "string");
          assert.equal(await sessions(db).lookup(actor.account), null);
          actor.account = next.handle;
          const fresh = await sync(actor, room);
          assert.ok(fresh.continuity?.proofUntil && fresh.continuity.proofUntil > fresh.now);
          assert.equal(fresh.self, base.self);
          assert.equal(fresh.role, base.role);
          assert.equal(fresh.deadline, base.deadline);
          assert.equal(fresh.revision, base.revision + 1);
          assert.deepEqual(fresh.placement, base.placement);
        }
        const after = await sessions(db).lookup(b.account);
        assert.equal(after?.device, before.device);
        assert.equal(after?.absolute, before.absolute);
        assert.equal(after?.fresh, false);
        t.diagnostic(
          `continuity proof ms ${times.join(", ")} idle body bytes ${Buffer.byteLength(JSON.stringify(request(h)))}`,
        );
        const back = snapshot(
          await run(b, "group-return", { ...mutation(await sync(b, room)), group }),
        );
        const ready = await sync(a, room);
        const candidate = person(ready, back.self);
        assert.ok(candidate.eligible);
        const cutoff = back.continuity?.proofUntil;
        assert.ok(cutoff);
        const boundaries = await sql(
          admin,
          `SELECT tm.delegation_target(m.room,m.device,m.account,$2::bigint-1) AS before,
          tm.delegation_target(m.room,m.device,m.account,$2) AS at_limit
          FROM tm.member m WHERE m.alias=$1`,
          [back.self, cutoff],
        );
        assert.deepEqual(boundaries, [{ before: true, at_limit: false }]);
        await act(a, "offer", ready, candidate);
        await act(b, "accept", await sync(b, room));
        const offer = async () => {
          const current = await sync(a, room);
          return act(a, "transfer-offer", current, person(current, back.self));
        };
        assert.ok((await offer()).transfer);
        const pending = await sync(b, room);
        const renewed = await proof(b, pending);
        assert.ok(typeof renewed !== "string");
        b.account = renewed.handle;
        assert.ok(!(await sync(a, room)).transfer);
        assert.ok(pending.transfer);
        assert.ok(
          "error" in
            (await run(b, "transfer-accept", {
              ...mutation(pending),
              transfer: pending.transfer.id,
            })),
        );
        const offered = await offer();
        assert.ok(offered.transfer);
        const accepted = snapshot(
          await run(b, "transfer-accept", {
            ...mutation(await sync(b, room)),
            transfer: offered.transfer.id,
          }),
        );
        assert.equal(accepted.role, "host");
        assert.equal(accepted.deadline, h.deadline);
        assert.equal(accepted.count, 2);
        assert.equal((await sync(a, room)).role, "participant");
        await sessions(db).logout(a.account);
        assert.equal((await sync(b, room)).role, "host");
      },
    );
    await t.test(
      "continuity: duplicate rotations serialize, rollback preserves authority and logout wins either order",
      async () => {
        const times = [];
        for (const mode of ["duplicate", "rollback", "logout-first", "logout-last"]) {
          const a = await user();
          await age(a.id, 1560000);
          const { room } = await setup(a);
          const base = await sync(a, room);
          const change = (c: Connection) => renewMeetingOn(c, a.account, null, request(base), null);
          const logout = (c: Connection) => invalidateOn(c, a.account, "logout");
          if (mode === "logout-first") {
            const result = await contend(admin, [db, issuer], logout, change);
            assert.equal(result.second, null);
          } else if (mode === "logout-last") {
            const result = await contend(admin, [issuer, db], change, logout);
            assert.ok(result.first);
            assert.equal(await sessions(db).lookup(result.first.handle), null);
          } else {
            const result = await contend(admin, issuer, change, change, mode === "rollback");
            assert.equal(!!result.first, mode === "duplicate");
            assert.equal(!!result.second, mode === "rollback");
            const next = result.first ?? result.second;
            assert.ok(next);
            const active = await sync({ ...a, account: next.handle }, room);
            assert.equal(active.until, next.expires);
            assert.ok(active.until > base.until && active.until < base.deadline);
            assert.equal(active.continuity?.renewBy, next.expires);
            assert.equal(await issuer.transaction(change), null);
            times.push(result.elapsed.toFixed(1));
          }
          assert.equal(await sessions(db).lookup(a.account), null);
          assert.equal(db.busy + issuer.busy, 0);
        }
        t.diagnostic(
          `continuity barrier ms ${times.join(", ")}; outstanding clients ${issuer.busy + db.busy}`,
        );
      },
    );
    await t.test(
      "continuity: issuer-only, no passkey or external step-up, no extension at absolute expiry",
      async () => {
        const a = await user();
        const { room } = await setup(a);
        const s = await sync(a, room);
        await assert.rejects(
          db.transaction((c) => renewMeetingOn(c, a.account, null, request(s), null)),
          /database_42501/,
        );
        for (const via of ["passkey", "external"]) {
          await sql(
            admin,
            "UPDATE tm.account_session SET via_passkey=$2,federated=NOT $2 WHERE account=$1",
            [a.id, via === "passkey"],
          );
          const base = await sync(a, room);
          assert.equal(base.continuity?.proofUntil, null);
          assert.equal(await proof(a, base), "invalid_proof");
        }
        await sql(
          admin,
          "UPDATE tm.account_session SET issued=tm.now_ms()-43190000 WHERE account=$1",
          [a.id],
        );
        await sql(
          admin,
          "UPDATE tm.device SET expires=expires WHERE account_session IN (SELECT id FROM tm.account_session WHERE account=$1)",
          [a.id],
        );
        const limited = await sync(a, room);
        assert.equal(limited.continuity?.renewBy, null);
        await freeze(limited.until, async (c) => {
          assert.equal(await renewMeetingOn(c, a.account, null, request(limited), null), null);
        });
        const expected = await verify(issuer, a.email, a.password);
        assert.ok(expected);
        await sessions(db).logout(a.account);
        assert.equal(
          await issuer.transaction((c) =>
            renewMeetingOn(c, a.account, null, request(limited, a.password), expected),
          ),
          null,
        );
      },
    );
    await t.test(
      "continuity: removal and end fence even correctly verified delayed submissions",
      async () => {
        const a = await user(),
          b = await user();
        const { room, locator } = await setup(a);
        await instant(db, b, "join", { key: randomUUID(), locator });
        await act(a, "all", await sync(a, room));
        const peer = await connect(b, room);
        const current = await sync(a, room);
        const expected = await verify(issuer, b.email, b.password);
        assert.ok(expected);
        const removed = await contend(
          admin,
          [db, issuer],
          command(a, "remove", mutation(current, person(current, peer.self))),
          (c) => renewMeetingOn(c, b.account, null, request(peer, b.password), expected),
        );
        assert.ok(removed.first && "kind" in removed.first && removed.first.kind === "snapshot");
        assert.equal(removed.second, null);
        const final = await sync(a, room);
        const closed = await instant(db, a, "end", { room, version: String(final.version) });
        assert.ok("kind" in closed.result && closed.result.kind === "closed");
        assert.equal(await proof(a, final), "invalid_proof");
      },
    );
  } finally {
    await issuer.close();
  }
}
