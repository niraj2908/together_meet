// Opt-in synthetic preflight. Optional loopback counters, never media grants.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { directory } from "../../apps/api/src/database/config.ts";
import { type Caller, executeControl } from "../../apps/api/src/database/control.ts";
import { instant } from "../../apps/api/src/database/instant.ts";
import { Database } from "../../apps/api/src/database/pool.ts";
import { SessionHandle, sessions } from "../../apps/api/src/database/sessions.ts";
import { status } from "../../tools/cluster.ts";
import { dbSpace } from "../../tools/resources.ts";
import { controlFixtures, mutation, person, snapshot } from "../database/control.ts";
import { contend } from "../database/fixtures.ts";
import { fixture } from "../database/lifecycle.ts";
import { Dispatch } from "./dispatch.ts";
import { ShadowPath } from "./lease.ts";

// Test observer only. One read-only MVCC snapshot after committed control
// transitions, never a runtime decision. No control sync or idle refresh.
// Deliberately limited to a verified owner, members and general guests.
const observe = `
WITH tick AS MATERIALIZED (SELECT tm.now_ms() AS v),
parties AS (
 SELECT m.alias, m.revision, m.breakout, m.person=q.host AS owner,
   d.id, d.epoch, s.id AS sid, q.version, v,
   least(q.deadline,q.seen+20000,d.expires,tm.session_until(s),
     CASE WHEN m.person<>q.host THEN m.contact+20000 END) AS cutoff,
   CASE WHEN m.role='guest' THEN m.anchor=$4 AND m.guest_key=$5 AND s.id IS NULL
     ELSE s.digest=$3 END AS sender,
   CASE WHEN m.role='guest' THEN m.anchor=$7 AND m.guest_key=$8 AND s.id IS NULL
     ELSE s.digest=$6 END AS receiver
 FROM tm.room q JOIN tm.member m ON m.room=q.id
 JOIN tm.device d ON d.room=q.id AND d.id=m.device AND d.person=m.person
 LEFT JOIN tm.account_session s ON s.id=d.account_session AND s.account=m.account
 LEFT JOIN tm.account a ON a.id=s.account
 CROSS JOIN tick
 WHERE q.public_ref=$1 AND q.host_role='host' AND q.closed_ms IS NULL
   AND q.version=$2 AND q.observed<=v AND tm.present(q,v)
   AND m.state='connected' AND NOT m.away AND (m.breakout IS NULL OR m.inside)
   AND NOT d.revoked AND d.epoch=m.device_epoch AND d.expires>v
   AND NOT EXISTS (SELECT FROM tm.removal r WHERE r.room=q.id AND r.person=m.person)
   AND ((m.role='guest' AND m.account IS NULL AND d.account_session IS NULL) OR
      (m.role IN ('host','participant','coHost') AND tm.session_valid(s,a.session_epoch,v)
       AND tm.account_allowed(a.id,a.session_epoch,v)))
)
SELECT p.v, least(p.cutoff,r.cutoff,h.cutoff) AS until,
  jsonb_build_array(p.version,h.alias,h.epoch,p.breakout,p.alias,p.revision,p.id,p.epoch,p.sid,
      r.alias,r.revision,r.id,r.epoch,r.sid)::text AS binding
FROM parties p JOIN parties r ON p.alias<>r.alias AND p.breakout IS NOT DISTINCT FROM r.breakout
JOIN parties h ON h.owner
WHERE p.sender AND r.receiver AND least(p.cutoff,r.cutoff,h.cutoff)>p.v
LIMIT 2`;

function digests(x: Caller) {
  assert.ok(x.account ? !x.pre && !x.guest : x.pre && x.guest);
  return [x.account, x.pre, x.guest].map(
    (v) => v && createHash("sha256").update(SessionHandle.parameter(v)).digest(),
  );
}

function sample(reader: Database, room: string, version: number, from: Caller, to: Caller) {
  return reader.transaction(async (c) => {
    await c.query("SET TRANSACTION READ ONLY");
    const { rows } = await c.query(observe, [room, version, ...digests(from), ...digests(to)]);
    if (rows.length !== 1) return null;
    const row = rows[0];
    const validated = Number(row.v),
      until = Number(row.until);
    assert.ok(Number.isSafeInteger(validated) && Number.isSafeInteger(until) && until > validated);
    assert.ok(typeof row.binding === "string");
    return {
      binding: createHash("sha256").update(room).update(row.binding).digest("hex"),
      validated,
      until,
      sequence: 1,
    };
  });
}

test("isolated Stage 3A control preflight", { timeout: 60000 }, async (t) => {
  assert.ok(
    process.env.TM_DB_TEST === "isolated" && /^[a-f0-9]{16}$/.test(process.env.TM_DB_TRIAL ?? ""),
  );
  const root = directory("test");
  dbSpace("db-test", root);
  await status("test");
  const lock = openSync(`${root}/trial.lock`, "wx", 0o600);
  const admin = new Database("test", "operator"),
    issuer = new Database("test", "issuer"),
    db = new Database("test");
  t.after(async () => {
    await Promise.all([db.close(), admin.close(), issuer.close()]);
    closeSync(lock);
    unlinkSync(`${root}/trial.lock`);
  });
  const { setup, guest, sync, act, connect, run } = controlFixtures(admin, db);
  const registered = async () => {
    const f = await fixture(admin, issuer);
    return { account: f.handle, pre: null, host: null, guest: null };
  };
  if (process.env.TM_LAB_COUNTERS) {
    assert.equal(process.platform, "darwin");
    const short = process.env.TM_LAB_COUNTERS === "short";
    assert.ok(short || process.env.TM_LAB_COUNTERS === "1");
    for (const fault of short ? ["session", "device"] : ["stop", "partition", "freeze"]) {
      let passed = false;
      await t.test(`isolated loopback counters: ${fault}`, async () => {
        const { host, room, locator } = await setup(await registered());
        const peer: Caller = fault === "session" ? await registered() : await guest(locator, "A");
        if (peer.account) {
          const joined = await instant(db, peer, "join", { locator, key: randomUUID() });
          assert.ok("kind" in joined.result && joined.result.kind === "pending");
        }
        await act(host, "all", await sync(host, room));
        const attendee = await connect(peer, room);
        const h = await sync(host, room);
        const read = (version: number) =>
          fault === "session"
            ? sample(admin, room, version, peer, host)
            : sample(admin, room, version, host, peer);
        // A fresh process and private pipe for this one direction and generation.
        // No identity, credentials, absolute clock or payload leaves this fixture.
        const child = spawn("python3", ["-I", "-B", "tests/media/counter_probe.py", fault], {
          stdio: ["pipe", "pipe", "inherit"],
          env: { PATH: process.env.PATH },
        });
        const done = new Promise<number | null>((resolve, reject) => {
          child.once("error", reject);
          child.once("close", resolve);
        });
        const steps = [
          "validate",
          ...(short ? [] : ["remove"]),
          ...(fault === "stop" ? [] : ["recheck"]),
          "result",
        ];
        try {
          for await (const line of createInterface({ input: child.stdout })) {
            const step = steps.shift();
            assert.equal(line.split(" ")[0], step);
            if (step === "validate") {
              // Shorten one synthetic endpoint, leaving host and room lifetime intact.
              if (short)
                await admin.transaction(async (c) => {
                  const changed =
                    fault === "session"
                      ? await c.query(
                          "UPDATE tm.account_session SET issued=observed-1798000,activity=observed-1798000 WHERE digest=$1",
                          [digests(peer)[0]],
                        )
                      : await c.query(
                          `UPDATE tm.device d SET expires=tm.now_ms()+3000
                    FROM tm.member m JOIN tm.room q ON q.id=m.room
                    WHERE d.room=m.room AND d.id=m.device AND m.alias=$1 AND q.public_ref=$2 AND m.role='guest'`,
                          [attendee.self, room],
                        );
                  assert.equal(changed.rowCount, 1);
                });
              const p = await read(h.version);
              assert.ok(p);
              if (short) assert.ok(p.until - p.validated <= (fault === "session" ? 2000 : 3000));
              child.stdin.write(`${Math.min(10000, p.until - p.validated)}\n`);
            } else if (step === "result") {
              const stats = JSON.parse(line.slice(7));
              assert.equal(stats.mode, fault);
              assert.ok(stats.sent > 0 && stats.lastMs[1] < stats.deadlineMs);
              console.log("counter", JSON.stringify(stats));
            } else {
              if (step === "remove") await act(host, "remove", h, person(h, attendee.self));
              const fresh = await sync(host, room);
              assert.equal(await read(fresh.version), null);
              assert.equal(await read(h.version), null);
              child.stdin.write("1\n");
            }
          }
          assert.equal(await done, 0);
          assert.deepEqual(steps, []);
        } finally {
          child.stdin.end();
          await done;
          const end = await sync(host, room);
          const closed = await instant(db, host, "end", { room, version: String(end.version) });
          assert.ok(!("error" in closed.result));
        }
        assert.equal(db.busy, 0);
        passed = true;
      });
      if (!passed) break;
    }
    return;
  }
  await t.test(
    "waiting, rejection, device scope, breakout, disconnect, removal and end",
    async () => {
      const { room, host, locator } = await setup(await registered());
      const a = await guest(locator, "A"),
        b = await guest(locator, "B"),
        c = await guest(locator, "C");
      const read = async (from: Caller, to: Caller) =>
        sample(admin, room, (await sync(host, room)).version, from, to);
      assert.equal(await read(host, a), null);
      await act(
        host,
        "reject",
        await sync(host, room),
        person(await sync(host, room), (await sync(c, room)).self),
      );
      assert.equal(await read(c, host), null);
      await act(host, "all", await sync(host, room));
      assert.equal(await read(host, a), null);
      const x = await connect(a, room);
      await connect(b, room);
      const start = await read(a, b);
      assert.ok(start);
      // The observer must never create contact as a side effect.
      const stamps = async () =>
        admin.transaction(
          async (c) =>
            (
              await c.query(
                "SELECT q.seen,q.observed,m.contact FROM tm.room q JOIN tm.member m ON m.room=q.id WHERE q.public_ref=$1 ORDER BY m.person",
                [room],
              )
            ).rows,
        );
      const version = (await sync(host, room)).version;
      const original = await stamps();
      assert.ok(await sample(admin, room, version, b, a));
      assert.deepEqual(await stamps(), original);
      const unavailable = new Database("test", "operator");
      await unavailable.close();
      await assert.rejects(sample(unavailable, room, version, b, a), /pool_closed/);
      const path = new ShadowPath(start, {
        now: start.validated,
        uncertainty: 0,
        continuous: true,
      });
      assert.ok(
        path.enqueue("audio", 100, { now: start.validated, uncertainty: 0, continuous: true }, 1),
      );
      assert.equal(await read({ ...a, pre: b.pre }, b), null);
      assert.equal(await read(a, a), null);
      const first = snapshot(
        await run(host, "group-create", { ...mutation(await sync(host, room)), name: "A" }),
      );
      const group = first.groups?.[0]?.id;
      assert.ok(group);
      const assign = async (who: Caller) => {
        const member = await sync(who, room),
          h = await sync(host, room);
        snapshot(
          await run(host, "group-assign", { ...mutation(h, person(h, member.self)), group }),
        );
        assert.equal(await read(a, b), null);
        snapshot(await run(who, "group-enter", { ...mutation(await sync(who, room)), group }));
      };
      await assign(a);
      assert.equal(await read(a, b), null);
      path.stop();
      assert.equal(path.pending, 0);
      await assign(b);
      const together = await read(a, b);
      assert.ok(together && together.binding !== start.binding);
      assert.equal(await read(host, a), null);
      const away = await act(a, "disconnect", await sync(a, room));
      assert.equal(await read(a, b), null);
      await act(a, "resume", away);
      const back = await read(a, b);
      assert.ok(back && back.binding !== together.binding);
      assert.ok(
        !path.renew(
          { ...back, sequence: 2 },
          { now: back.validated, uncertainty: 0, continuous: true },
        ),
      );
      const h = await sync(host, room);
      await act(host, "remove", h, person(h, x.self));
      assert.equal(await read(a, b), null);
      const end = await sync(host, room);
      snapshot(await run(host, "group-close-all", mutation(end)));
      const active = await sync(host, room);
      assert.ok(await read(host, b));
      const done = await instant(db, host, "end", { room, version: String(active.version) });
      assert.ok(!("error" in done.result));
      assert.equal(await sample(admin, room, active.version, host, b), null);
    },
  );
  await t.test(
    "transfer changes the binding, logout fences the old participant and expiry fences the owner",
    async () => {
      const a = await registered(),
        b = await registered();
      const { room, locator } = await setup(a);
      const joined = await instant(db, b, "join", { locator, key: randomUUID() });
      assert.ok("kind" in joined.result && joined.result.kind === "pending");
      await act(a, "all", await sync(a, room));
      const peer = await connect(b, room);
      const owner = await sync(a, room);
      await act(a, "offer", owner, person(owner, peer.self));
      const co = await act(b, "accept", await sync(b, room));
      const s = await sync(a, room);
      const before = await sample(admin, room, s.version, a, b);
      assert.ok(before);
      await act(a, "transfer-offer", s, person(s, co.self));
      const invite = await sync(b, room);
      assert.ok(invite.transfer);
      const accepted = snapshot(
        await run(b, "transfer-accept", { ...mutation(invite), transfer: invite.transfer.id }),
      );
      assert.equal(accepted.role, "host");
      assert.equal(await sample(admin, room, s.version, a, b), null);
      const after = await sample(admin, room, accepted.version, a, b);
      assert.ok(after && after.binding !== before.binding);
      assert.ok(await sessions(db).logout(a.account));
      const h = await sync(b, room);
      assert.equal(await sample(admin, room, h.version, a, b), null);
      assert.equal(h.role, "host");
      const g = await guest(await issueLink(), "D");
      await act(b, "all", await sync(b, room));
      await connect(g, room);
      const current = await sync(b, room);
      assert.ok(await sample(admin, room, current.version, b, g));
      await admin.transaction(async (c) => {
        await c.query(
          "UPDATE tm.account_session SET activity=activity-1800000,issued=issued-1800000 WHERE digest=$1",
          [digests(b)[0]],
        );
      });
      assert.equal(await sample(admin, room, current.version, b, g), null);
      async function issueLink() {
        const shared = await instant(db, b, "invite", { room, version: String(h.version) });
        assert.ok("reference" in shared.result);
        return shared.result.reference;
      }
    },
  );
  await t.test("five guest control cycles release the seat and deny stale pairs", async () => {
    const { room, host, locator } = await setup(await registered());
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      const member = await guest(locator, "Synthetic");
      await act(host, "all", await sync(host, room));
      const peer = await connect(member, room);
      assert.equal(peer.count, 2);
      assert.ok(await sample(admin, room, peer.version, host, member));
      assert.deepEqual(await run(member, "leave", mutation(peer)), {
        kind: "terminal",
        reason: "left",
      });
      const alone = await sync(host, room);
      assert.equal(alone.count, 1);
      assert.equal(await sample(admin, room, alone.version, host, member), null);
      assert.equal(db.busy, 0);
      times.push(Math.round(performance.now() - started));
    }
    const last = await sync(host, room);
    const ended = await instant(db, host, "end", { room, version: String(last.version) });
    assert.ok(!("error" in ended.result));
    console.log("control cycles ms", times);
  });
  await t.test("bounded caller cohorts drain, with the fourth slot reserved", async () => {
    const { host, room, locator } = await setup(await registered());
    const users: Caller[] = [host];
    for (let i = 1; i < 8; i++) users.push(await guest(locator, `User ${i}`));
    await act(host, "all", await sync(host, room));
    for (const u of users.slice(1)) await connect(u, room);
    try {
      // Positive control: force overlapping real syncs, observe via pg_blocking_pids.
      const first = users[0],
        second = users[1];
      assert.ok(first && second);
      const overlap = await contend(
        admin,
        db,
        (c) => executeControl(c, first, "sync", { room }),
        (c) => executeControl(c, second, "sync", { room }),
      );
      assert.equal(snapshot(overlap.second.result).count, 8);
      console.log("control lock barrier ms", +overlap.elapsed.toFixed(2));
      for (const width of [1, 4, 8]) await probe(db, room, users.slice(0, width));
    } finally {
      const last = await sync(host, room);
      const ended = await instant(db, host, "end", { room, version: String(last.version) });
      assert.ok(!("error" in ended.result));
    }
    assert.equal(db.busy, 0);
  });
});

async function probe(db: Database, room: string, users: Caller[]) {
  const lanes = new Dispatch();
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  // Explicitly distinguish a reduced load from the original simultaneous burst.
  const spacing = users.length === 8 && process.env.TM_LAB_BURST !== "1" ? 25 : 0;
  const checkout: number[] = [],
    command: number[] = [],
    batch: number[] = [],
    guardPeaks: number[] = [],
    busy: number[] = [];
  const before = process.memoryUsage.rss(),
    cpu = process.cpuUsage();
  const sampler = setInterval(() => busy.push(db.busy), 1000);
  histogram.enable();
  let peak = 0,
    maxQueue = 0,
    maxBytes = 0;
  try {
    for (const seed of [17, 41, 73]) {
      let maxGuard = 0;
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        const queue = users.slice();
        for (let j = 0; j < (seed + i) % users.length; j++) queue.push(queue.shift() as Caller);
        const jobs = await Promise.allSettled(
          queue.map(async (actor, index) => {
            const due = start + index * spacing;
            if (due > performance.now()) await wait(Math.ceil(due - performance.now()));
            return lanes.submit(room, "sync", due + 100, async () => {
              const dispatched = performance.now();
              maxQueue = Math.max(maxQueue, dispatched - due);
              assert.ok(dispatched - due < 100, "optional read queue expired");
              const data = await db.transaction(async (c) => {
                peak = Math.max(peak, db.busy);
                const at = performance.now();
                checkout.push(at - dispatched);
                maxGuard = Math.max(maxGuard, at - due);
                assert.ok(at - due < 100, "read expired before query");
                const x = await executeControl(c, actor, "sync", { room });
                command.push(performance.now() - at);
                return snapshot(x.result);
              });
              assert.equal(data.count, 8);
              maxBytes = Math.max(maxBytes, Buffer.byteLength(JSON.stringify(data)));
            });
          }),
        );
        assert.equal(lanes.outstanding, 0);
        const failures = jobs.filter((job) => job.status === "rejected");
        if (failures.length) {
          console.error(
            "control failure",
            JSON.stringify({
              seed,
              batch: i + 1,
              width: users.length,
              spacing,
              failures: failures.length,
              completed: command.length,
              bufferedPeak: lanes.peak,
              maxQueue,
              maxGuard,
              peak,
              drain: db.busy,
              loopMaxMs: histogram.max / 1e6,
            }),
          );
          throw failures[0]?.reason;
        }
        assert.equal(db.busy, 0);
        batch.push(performance.now() - start);
        await wait(200);
      }
      guardPeaks.push(+maxGuard.toFixed(2));
    }
  } finally {
    clearInterval(sampler);
    histogram.disable();
  }
  const elapsed = process.cpuUsage(cpu);
  const pct = (values: number[], fraction: number) => {
    const v = values.sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
    assert.ok(v !== undefined);
    return Number(v.toFixed(2));
  };
  console.log(
    "control",
    JSON.stringify({
      callers: users.length,
      n: checkout.length,
      spacing,
      bufferedPeak: lanes.peak,
      guardPeaks,
      maxQueue: +maxQueue.toFixed(2),
      checkoutMaxUpper: pct(checkout, 1),
      rootMaxUpper: pct(command, 1),
      batchMedian: pct(batch, 0.5),
      batchMax: pct(batch, 1),
      peak,
      busy,
      maxBytes,
      rss: [before, process.memoryUsage.rss()],
      cpuMs: Math.round((elapsed.user + elapsed.system) / 1000),
      loopMaxMs: +(histogram.max / 1e6).toFixed(2),
      drain: db.busy,
    }),
  );
  assert.ok(peak <= 3 && busy.every((n) => n <= 3));
}
