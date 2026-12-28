import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { DatabaseError } from "../../apps/api/src/database/config.ts";
import { createApp } from "../../apps/api/src/app.ts";
import { instant, reference, type Authority } from "../../apps/api/src/database/instant.ts";
import type { Connection, Database } from "../../apps/api/src/database/pool.ts";
import { issueSession, SessionHandle, sessions } from "../../apps/api/src/database/sessions.ts";
import {
  meetingPath,
  meetingResult,
  type MeetingAction,
  type MeetingBody,
  type MeetingResult,
} from "../../packages/contracts/src/index.ts";
import { contend, sql } from "./fixtures.ts";
import { controlFixtures, snapshot } from "./control.ts";
import { renewMeetingOn } from "../../apps/api/src/database/continuity.ts";

const key = () => ({ key: randomUUID() });
const action = (m: { room: string; version: number }) => ({
  room: m.room,
  version: String(m.version),
});
const digest = (x: string) => createHash("sha256").update(x).digest();
function host(x: MeetingResult) {
  assert.ok("kind" in x && x.kind === "host", "expected authorized host");
  return x;
}
function share(x: MeetingResult) {
  assert.ok("reference" in x, "expected freshly issued invitation");
  return x;
}
export async function instantTests(t: TestContext, owner: Database, db: Database) {
  const read = (text: string, values: unknown[] = []) => sql(owner, text, values);
  async function account(verified = false) {
    return owner.transaction(async (c) => {
      const id = randomUUID();
      await c.query("INSERT INTO tm.account(id) VALUES($1)", [id]);
      await c.query("INSERT INTO tm.email_identity(account,email,verified) VALUES($1,$2,$3)", [
        id,
        `${id}@example.invalid`,
        verified,
      ]);
      const { handle } = await issueSession(c, id);
      return { account: handle, host: null, pre: null };
    });
  }
  const call = async (auth: Authority, op: MeetingAction, input: MeetingBody = {}) =>
    (await instant(db, auth, op, input)).result;
  const denied = { error: "invalid_meeting" };
  await t.test(
    "loopback CSRF, registered request, restricted cookie, revocation and independent anonymous quota",
    async () => {
      const app = createApp({ port: 5164, environment: "test" });
      const origin = "http://127.0.0.1:5164";
      const auth = await account();
      const bytes = SessionHandle.parameter(auth.account).toString("base64url");
      const sid = `tm-local-account=${bytes}`;
      const headers = { host: origin.slice(7), origin, cookie: sid };
      try {
        const bootstrap = await app.inject({ url: "/api/v1/auth/session", headers });
        const csrf = bootstrap.json().csrf;
        const send = async (
          op: MeetingAction,
          input: MeetingBody,
          extra: Record<string, string> = {},
        ) => {
          const res = await app.inject({
            method: "POST",
            url: meetingPath + op,
            headers: { ...headers, "x-csrf-token": csrf, ...extra },
            payload: input,
          });
          const data: unknown = res.json();
          assert.ok(meetingResult(op, data));
          assert.ok(
            !res.body.includes(bytes) && !res.body.includes(csrf) && !res.body.includes("digest"),
          );
          assert.equal(res.headers["cache-control"], "no-store");
          return {
            data,
            status: res.statusCode,
            cookie: res.cookies.find((c) => c.name === "tm-local-host"),
          };
        };
        assert.equal(
          (await send("create", key(), { origin: "https://example.invalid" })).status,
          403,
        );
        assert.equal((await send("restricted", key(), { "x-csrf-token": "" })).status, 403);
        assert.equal((await send("create", { ...key(), room: reference() })).status, 400);
        assert.equal((await send("create", key())).status, 404);
        const request = key();
        const first = await send("restricted", request);
        const room = host(first.data);
        assert.ok(room.restricted && first.cookie?.httpOnly);
        const proof = { cookie: `${sid}; tm-local-host=${first.cookie.value}` };
        assert.equal((await send("start", action(room))).status, 404);
        assert.ok(host((await send("restricted", request, proof)).data).room === room.room);
        assert.equal((await send("restricted", key(), proof)).status, 429);
        const started = host((await send("start", action(room), proof)).data);
        const invite = share((await send("invite", action(started), proof)).data);
        // Use the existing quota fixture. Roll back the shortened sponsor
        // lifetime and rotation before exercising real logout below.
        const { command, freeze, sync } = controlFixtures(owner, db);
        const creator = { ...auth, guest: null, host: SessionHandle.parse(first.cookie.value) };
        const current = await sync(creator, room.room);
        assert.equal(current.role, "anonymousHost");
        assert.equal(current.continuity?.proofUntil, null);
        await freeze(current.now, async (c) => {
          await c.query(
            "UPDATE tm.account_session SET issued=issued-1560000,activity=activity-1560000 WHERE digest=sha256($1)",
            [SessionHandle.parameter(auth.account)],
          );
          await c.query(
            "UPDATE tm.device SET expires=expires WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1)",
            [room.room],
          );
          const body = {
            ...action(current),
            self: current.self,
            revision: String(current.revision),
          };
          assert.equal(await renewMeetingOn(c, auth.account, null, body, null), null);
          const renewed = await renewMeetingOn(c, auth.account, creator.host, body, null);
          assert.ok(renewed);
          const kept = snapshot(
            await command({ ...creator, account: renewed.handle }, "sync", { room: room.room })(c),
          );
          assert.equal(kept.role, "anonymousHost");
          assert.equal(kept.until, current.until);
          assert.equal(kept.continuity?.proofUntil, null);
        });
        const visitor = await account();
        const joined = await call(visitor, "join", { ...key(), locator: invite.reference });
        assert.ok("kind" in joined && joined.kind === "pending");
        await sessions(db).logout(auth.account);
        assert.equal((await send("state", { room: room.room }, proof)).status, 401);
        assert.deepEqual(await call(visitor, "state", { room: room.room }), { kind: "closed" });
        const guest = { pre: SessionHandle.create(), account: null, host: null };
        const next = await instant(db, guest, "restricted", key());
        assert.ok(next.issued);
        const lobby = host(next.result);
        assert.deepEqual(await call(guest, "end", action(lobby)), denied);
        assert.deepEqual(await call({ ...guest, host: next.issued }, "end", action(lobby)), {
          kind: "closed",
        });
        assert.deepEqual(await call(guest, "restricted", key()), { error: "limited" });
      } finally {
        await app.close();
      }
    },
  );
  await t.test(
    "verified owner, duplicate opens, collision rollback, exclusive start and request receipts",
    async () => {
      const a = await account(true),
        b = await account(),
        other = await account(true);
      const request = key();
      const before = performance.now();
      const rooms = await Promise.all([call(a, "create", request), call(a, "create", request)]);
      const lobby = host(rooms[0]);
      assert.deepEqual(rooms[1], lobby);
      assert.equal(lobby.phase, "waiting");
      let tries = 0;
      const collision = await instant(db, other, "create", key(), () =>
        ++tries === 1 ? lobby.room : reference(),
      );
      assert.ok(host(collision.result).room !== lobby.room && tries === 2);
      assert.deepEqual(await call(other, "state", { room: lobby.room }), denied);
      for (const op of ["start", "invite", "end"] as const)
        assert.deepEqual(await call(b, op, action(lobby)), denied);
      const invite = share(await call(a, "invite", action(lobby)));
      const join = { ...key(), locator: invite.reference };
      const pair = await Promise.all([
        call(b, "join", join),
        call(b, "join", { ...key(), locator: invite.code }),
      ]);
      const waiting = pair[0];
      assert.ok(waiting && "kind" in waiting && waiting.kind === "pending");
      assert.deepEqual(pair[1], waiting);
      assert.deepEqual(await call(b, "home"), waiting);
      assert.deepEqual(await call(b, "join", join), waiting);
      const [row] = await read(
        `SELECT x.id,x.started,h.uses,h.link_digest,h.code_digest,
        (SELECT count(*) FROM tm.member WHERE room=x.id AND state='connected')::int AS seats
        FROM tm.room x JOIN tm.share h ON h.room=x.id WHERE public_ref=$1`,
        [lobby.room],
      );
      assert.ok(
        row.started === null &&
          row.seats === 0 &&
          row.uses === 1 &&
          row.link_digest.equals(digest(invite.reference)) &&
          row.code_digest.equals(digest(invite.code)),
      );
      const starts = await Promise.all([
        call(a, "start", action(invite)),
        call(a, "start", action(invite)),
      ]);
      const active = host(starts[0]);
      assert.equal(active.phase, "active");
      assert.deepEqual(starts[1], active);
      const [snapshot] = await read(
        `SELECT deadline-started AS duration,(SELECT count(*) FROM tm.member
        WHERE room=$1 AND state='connected') AS seats FROM tm.room WHERE id=$1`,
        [row.id],
      );
      assert.equal(Number(snapshot.duration), 2400000);
      assert.equal(Number(snapshot.seats), 1);
      t.diagnostic(
        "two creates, collision retry, access checks, sharing, concurrent joins, reads and starts ms " +
          (performance.now() - before).toFixed(1),
      );
      assert.deepEqual(await call(b, "withdraw", action(waiting)), { kind: "withdrawn" });
      const reapply = await call(b, "join", { ...key(), locator: invite.code });
      assert.ok(
        "kind" in reapply && reapply.kind === "pending" && reapply.version > waiting.version,
      );
      assert.deepEqual(await call(b, "join", join), denied);
      assert.deepEqual(await call(a, "end", action(active)), { kind: "closed" });
      assert.deepEqual(await call(a, "create", request), denied);
      await assert.rejects(
        read("UPDATE tm.room SET state='active',closed_ms=null WHERE id=$1", [row.id]),
        /database_23514/,
      );
      for (const query of [
        "SELECT * FROM tm.share",
        "UPDATE tm.room SET version=100",
        "SELECT tm.unshare(gen_random_uuid())",
        "SELECT * FROM tm.request_receipt",
      ])
        await assert.rejects(sql(db, query), /database_42501/);
    },
  );
  await t.test(
    "blocking root locks fence end, rollback and rotation against admission",
    async () => {
      const a = await account(true);
      let latest = share(await call(a, "invite", action(host(await call(a, "create", key())))));
      const access = (user: typeof a) => SessionHandle.parameter(user.account);
      const wait = async (op: "invite" | "end" | "revoke", rollback = false) => {
        const b = await account();
        const locator = latest.reference;
        const next = reference();
        const change = async (c: Connection) =>
          (
            await c.query("SELECT tm.instant($1,$2,null,null,$3,null,$4,$5,$6) AS x", [
              op,
              access(a),
              latest.room,
              latest.version,
              digest(next),
              digest(reference()),
            ])
          ).rows[0].x;
        const join = async (c: Connection) =>
          (
            await c.query("SELECT tm.instant('join',$1,null,null,null,$2,null,$3,null) AS x", [
              access(b),
              randomUUID(),
              digest(locator),
            ])
          ).rows[0].x;
        const result = await contend(owner, db, change, join, rollback);
        t.diagnostic(`${op} lock observed ms ${result.elapsed.toFixed(1)}`);
        if (rollback) {
          assert.equal(result.second.kind, "pending");
          return b;
        }
        assert.deepEqual(result.second, denied);
        if (op === "invite") {
          assert.equal(result.first.kind, "host");
          latest = { ...latest, version: result.first.version, reference: next };
        }
        return b;
      };
      const pending = await wait("end", true);
      await wait("invite");
      assert.deepEqual(await call(pending, "state", { room: latest.room }), { kind: "closed" });
      await wait("revoke");
      latest = share(await call(a, "invite", action(host(await call(a, "home")))));
      await wait("end");
    },
  );
  await t.test(
    "server expiry at equality, independent alias expiry and revoked session denial",
    async () => {
      const a = await account(true);
      const b = await account();
      const lobby = host(await call(a, "create", key()));
      const invite = share(await call(a, "invite", action(lobby)));
      const clock = async (ms: number, op: string, user: typeof a, locator?: string) => {
        let output: unknown;
        await assert.rejects(
          owner.transaction(async (c) => {
            assert.ok(Number.isSafeInteger(ms));
            // Transactional frozen database clock, rolled back along with the operation.
            await c.query(
              `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${ms}::bigint'`,
            );
            output = (
              await c.query("SELECT tm.instant($1,$2,null,null,$3,$4,$5,$6,null) AS result", [
                op,
                SessionHandle.parameter(user.account),
                invite.room,
                randomUUID(),
                invite.version,
                locator ? digest(locator) : null,
              ])
            ).rows[0].result;
            throw new DatabaseError("clock_rollback");
          }),
          /clock_rollback/,
        );
        return output;
      };
      assert.deepEqual(await clock(lobby.until, "start", a), { kind: "closed" });
      const active = host(await call(a, "start", action(invite)));
      assert.ok(invite.codeUntil);
      await read(
        "UPDATE tm.share SET issued=issued-1,code_until=issued,expires=issued+2400000 WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1)",
        [active.room],
      );
      assert.deepEqual(await call(b, "join", { ...key(), locator: invite.code }), denied);
      const c = await account();
      const pending = await call(c, "join", { ...key(), locator: invite.reference });
      assert.ok("kind" in pending && pending.kind === "pending");
      await sessions(db).logout(c.account);
      assert.deepEqual(await call(c, "home"), { error: "expired" });
      assert.deepEqual(await clock(active.until, "state", a), { error: "expired" });
      const unknown = await account();
      assert.deepEqual(await call(unknown, "join", { ...key(), locator: reference() }), denied);
      assert.deepEqual(
        await call(unknown, "join", { ...key(), locator: invite.reference }),
        denied,
      );
      await read(
        "UPDATE tm.share SET expires=code_until WHERE room=(SELECT id FROM tm.room WHERE public_ref=$1)",
        [active.room],
      );
      const expired = await account();
      assert.deepEqual(
        await call(expired, "join", { ...key(), locator: invite.reference }),
        denied,
      );
      assert.equal(db.busy, 0);
    },
  );

  await t.test(
    "delayed commit, hard cutoff, bounded maintenance and recovery rollback",
    async () => {
      const a = await account(true),
        b = await account();
      const lobby = host(await call(a, "create", key()));
      const active = host(await call(a, "start", action(lobby)));
      const link = share(await call(a, "invite", action(active)));
      const [{ deadline }] = await read("SELECT deadline FROM tm.room WHERE public_ref=$1", [
        link.room,
      ]);
      assert.ok(Number.isSafeInteger(Number(deadline)));
      // Only the isolated operator can replace the clock. Both overrides roll back.
      const freeze = (c: Connection, time: number) =>
        c.query(
          `CREATE OR REPLACE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS 'SELECT ${time}::bigint'`,
        );
      await assert.rejects(
        owner.transaction(async (c) => {
          const result = await c.query(
            "SELECT tm.instant('join',$1,null,null,null,$2,null,$3,null) AS response",
            [SessionHandle.parameter(b.account), randomUUID(), digest(link.reference)],
          );
          assert.equal(result.rows[0].response.kind, "pending");
          await freeze(c, Number(deadline));
        }),
        /database_TM001/,
      );
      assert.deepEqual(await call(b, "home"), { kind: "idle" });
      let verified = false;
      await assert.rejects(
        owner.transaction(async (c) => {
          await freeze(c, Number(deadline));
          const late = await issueSession(
            c,
            (
              await c.query("SELECT account FROM tm.account_session WHERE digest=sha256($1)", [
                SessionHandle.parameter(b.account),
              ])
            ).rows[0].account,
          );
          const result = await c.query(
            "SELECT tm.instant('join',$1,null,null,null,$2,null,$3,null) AS response",
            [SessionHandle.parameter(late.handle), randomUUID(), digest(link.reference)],
          );
          assert.deepEqual(result.rows[0].response, denied);
          assert.equal(
            (await c.query("SELECT state FROM tm.room WHERE public_ref=$1", [link.room])).rows[0]
              .state,
            "expired",
          );
          await freeze(c, Number(deadline) + 43200000);
          for (let i = 0; i < 16; i++)
            if (!(await c.query("SELECT tm.clean_instant() AS changed")).rows[0].changed) break;
          assert.equal(
            (await c.query("SELECT FROM tm.room WHERE public_ref IS NOT NULL")).rowCount,
            0,
          );
          assert.equal(
            (await c.query("SELECT tm.clean_instant() AS changed")).rows[0].changed,
            false,
          );
          verified = true;
          throw new DatabaseError("clock_rollback");
        }),
        /clock_rollback/,
      );
      assert.ok(verified && host(await call(a, "home")).sharing);
      await assert.rejects(sql(db, "SELECT tm.clean_instant()"), /database_42501/);
    },
  );

  await t.test(
    "100 distinct pending requests consume no seats, exhaust a single share and retire on rotation",
    async () => {
      const a = await account(true);
      const link = share(await call(a, "invite", action(host(await call(a, "create", key())))));
      const first = await account();
      const ask = (user: Authority) => call(user, "join", { ...key(), locator: link.reference });
      const pending = await ask(first);
      assert.ok("kind" in pending && pending.kind === "pending");
      for (let i = 1; i < 100; i++) {
        const response = await ask(await account());
        assert.ok("kind" in response && response.kind === "pending");
      }
      const counts = async () =>
        (
          await read(
            `SELECT count(*) FILTER (WHERE m.state='waiting')::int AS queue,
    count(*) FILTER (WHERE m.state IN ('admitted','approved','connected','reconnecting'))::int AS seats
    FROM tm.member m JOIN tm.room r ON r.id=m.room WHERE r.public_ref=$1`,
            [link.room],
          )
        )[0];
      assert.deepEqual(await counts(), { queue: 100, seats: 0 });
      assert.deepEqual(await ask(await account()), denied);
      assert.deepEqual(await ask(first), pending);
      await call(first, "withdraw", action(pending));
      assert.deepEqual(await ask(await account()), denied);
      const next = share(await call(a, "invite", action(link)));
      assert.ok(next.reference !== link.reference && next.code !== link.code);
      assert.deepEqual(await counts(), { queue: 0, seats: 0 });
      assert.deepEqual(await ask(await account()), denied);
      await call(a, "end", action(next));
    },
  );
}
