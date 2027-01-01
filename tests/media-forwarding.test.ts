import assert from "node:assert/strict";
import test from "node:test";
import { partition, reconcile, replay, type Window } from "./media/conformance.ts";
import {
  type Command,
  modelAdapter,
  type Pair,
  type Route,
  scope,
  type Tail,
} from "./media/forwarding.ts";

const route: Route = {
  region: "local",
  root: "r",
  room: "a",
  placement: 1,
  roomDeadline: 40000,
  ownerEpoch: 1,
  policyRevision: 2,
  keyEpoch: 3,
  audience: "attendees",
  publisher: { member: "p", device: "d1", sessionEpoch: 1, membershipRevision: 4 },
  subscriber: { member: "q", device: "d2", sessionEpoch: 2, membershipRevision: 3 },
  source: "video",
  leg: "udp",
};

const at = (now: number, uncertainty = 0, generation = 1) => ({
  clock: { now, uncertainty, continuous: true },
  generation,
});
function proof(r: Route = route, validated = 0, sequence = 1, generation = 1): Pair {
  const right = (role: keyof Pair) => ({
    binding: scope(r, generation, role),
    sequence,
    validated,
    until: 60000,
    allowed: true,
    consent: true,
  });
  return { publish: right("publish"), subscribe: right("subscribe") };
}
const tail = { worker: 1, kernelNic: 2, toRelay: 1, relay: 3, relayKernelNic: 4, tlsRetry: 5 };
const bind = (pair = proof(), now = 0, generation = 1): Command => ({
  op: "bind",
  ...at(now, 0, generation),
  pair,
});
const queue = (
  now: number,
  counter: number,
  kind: "audio" | "video" | "repair" = "video",
): Command => ({ op: "queue", ...at(now), kind, counter, bytes: 1024, tail });
const send = (now: number, uncertainty = 0): Command => ({
  op: "dispatch",
  ...at(now, uncertainty),
  tail,
});

test("route binding pins both roles, breakout, device, generation, policy and source", async () => {
  const f = modelAdapter(route);
  assert.equal((await f.step(queue(0, 1))).state, "paused");
  for (const change of [
    { root: "other" },
    { room: "b" },
    { placement: 2 },
    { ownerEpoch: 2 },
    { policyRevision: 3 },
    { roomDeadline: 50000 },
    { keyEpoch: 4 },
    { source: "audio" },
    { audience: "staff" },
    { leg: "turn-udp" },
    { region: "foreign" },
    { publisher: { ...route.publisher, device: "d3" } },
    { subscriber: { ...route.subscriber, membershipRevision: 2 } },
    { publisher: { ...route.publisher, sessionEpoch: 2 } },
    { subscriber: { ...route.subscriber, member: "other" } },
  ] as const) {
    const wrong = proof({ ...route, ...change });
    for (const side of ["publish", "subscribe"] as const)
      assert.equal((await f.step(bind({ ...proof(), [side]: wrong[side] }))).accepted, false);
  }
  assert.equal((await f.step(bind({ ...proof(), subscribe: proof().publish }))).accepted, false);
  assert.equal((await f.step(bind())).accepted, true);
  assert.equal((await f.step(queue(0, 1, "audio"))).accepted, false);
  assert.throws(() => modelAdapter({ ...route, subscriber: route.publisher }));
});

test("separate validations intersect, stale halves and partial renewals cannot extend a grant", async () => {
  const f = modelAdapter(route);
  const p = proof(route, 25, 8);
  const s = proof(route, 120, 3);
  assert.equal((await f.step(bind({ ...p, subscribe: s.subscribe }, 1000))).cutoff, 10025);
  for (const pair of [
    proof(route, 2000, 4),
    proof(route, 100, 9),
    { ...proof(route, 2100, 10), subscribe: s.subscribe },
  ]) {
    const result = await f.step({ op: "renew", ...at(2200), pair });
    assert.equal(result.accepted, false);
    assert.equal(result.cutoff, 10025);
  }
  const fresh = proof(route, 4000, 11);
  assert.equal((await f.step({ op: "renew", ...at(9000), pair: fresh })).cutoff, 14000);
  const withdrawn = { ...fresh.subscribe, allowed: false, sequence: 12 };
  const result = await f.step({
    op: "renew",
    ...at(9100),
    pair: { ...fresh, subscribe: withdrawn },
  });
  assert.equal(result.state, "retired");
  assert.equal((await f.step(bind(fresh, 9200))).accepted, false);
});

test("both parties need explicit permission and consent, real stops purge only the affected pair", async () => {
  for (const side of ["publish", "subscribe"] as const)
    for (const field of ["allowed", "consent"] as const) {
      const p = proof();
      const denied = { ...p, [side]: { ...p[side], [field]: false } };
      assert.equal((await modelAdapter(route).step(bind(denied))).state, "retired");
    }
  const other = { ...route, subscriber: { ...route.subscriber, member: "z", device: "d3" } };
  const a = modelAdapter(route),
    b = modelAdapter(other);
  for (const [adapter, r] of [
    [a, route],
    [b, other],
  ] as const) {
    assert.ok((await adapter.step(bind(proof(r)))).accepted);
    assert.ok((await adapter.step(queue(99, 1, "repair"))).accepted);
  }
  const stop = await a.step({ op: "stop", ...at(100) });
  assert.deepEqual([stop.pending, stop.bytes, stop.state], [0, 0, "retired"]);
  assert.equal((await a.step(send(101))).handoff, null);
  assert.equal((await b.step(send(101))).handoff?.counter, 1);
});

test("three seeds, both directions, all downstream budgets and deadline edges", async () => {
  for (const seed of [17, 41, 73])
    for (const leg of ["udp", "turn-udp", "turn-tls"] as const)
      for (const reverse of [false, true])
        for (const uncertainty of [0, 249, 250, 251])
          for (const limit of [2000, 3000, 10000])
            for (const delta of [-1, 0, 1]) {
              const r = {
                ...route,
                leg,
                roomDeadline: limit === 3000 ? 3000 : 40000,
                publisher: reverse ? route.subscriber : route.publisher,
                subscriber: reverse ? route.publisher : route.subscriber,
              };
              const pair = proof(r);
              const role = reverse ? "publish" : "subscribe";
              const f = modelAdapter(r);
              const start = bind({
                ...pair,
                [role]: { ...pair[role], until: limit === 2000 ? 2000 : 60000 },
              });
              const result = await f.step(start);
              assert.equal(result.cutoff, limit);
              const remaining = leg === "udp" ? 3 : leg === "turn-udp" ? 11 : 16;
              const edge = limit - remaining - uncertainty + delta;
              assert.ok((await f.step(queue(edge - seed, 1, "repair"))).accepted);
              const actual = await f.step(send(edge, uncertainty));
              assert.equal(actual.accepted, delta < 0 && uncertainty <= 250);
              assert.equal(actual.pending, 0);
              if (actual.accepted) assert.equal(actual.drainBy, limit - 1);
              const entry = modelAdapter(r);
              await entry.step(start);
              const queued = await entry.step({
                ...queue(edge, 1, "repair"),
                ...at(edge, uncertainty),
              });
              assert.equal(queued.accepted, actual.accepted);
            }
});

test("unbounded downstream residence denies both enqueue and dispatch, including TLS retries", async () => {
  const r = { ...route, leg: "turn-tls" } as const;
  for (const key of Object.keys(tail))
    for (const invalid of [null, NaN, -1, Infinity]) {
      const invalidTail: Tail = { ...tail, [key]: invalid };
      for (const phase of ["queue", "dispatch"]) {
        const f = modelAdapter(r);
        await f.step(bind(proof(r)));
        if (phase === "dispatch") await f.step(queue(0, 1));
        const end = await f.step(
          phase === "queue"
            ? { op: "queue", kind: "video", counter: 1, bytes: 42, ...at(1), tail: invalidTail }
            : { op: "dispatch", ...at(1), tail: invalidTail },
        );
        assert.equal(end.state, "retired");
        assert.equal(end.bytes, 0);
      }
    }
});

test("renewal cannot refresh a queued copy, and a tighter decision cuts it off", async () => {
  for (const earlier of [true, false]) {
    const f = modelAdapter(route);
    await f.step(bind());
    assert.ok((await f.step(queue(9970, 1))).accepted);
    const p = proof(route, 9990, 2);
    const pair = earlier ? { ...p, publish: { ...p.publish, until: 9999 } } : p;
    assert.ok((await f.step({ op: "renew", ...at(9991), pair })).accepted);
    const out = await f.step(send(9997));
    assert.equal(out.handoff, null);
    assert.equal(out.state, earlier ? "retired" : "active");
    assert.equal(out.pending, 0);
  }
});

test("suspension, regression and clock loss fence old work before resume", async () => {
  for (const clock of [
    at(12000).clock,
    at(1999).clock,
    at(2001, 251).clock,
    { ...at(2001).clock, continuous: false },
  ]) {
    const f = modelAdapter(route);
    await f.step(bind());
    await f.step(queue(2000, 1));
    const result = await f.step({ op: "dispatch", generation: 1, clock, tail });
    assert.deepEqual([result.state, result.handoff, result.bytes], ["retired", null, 0]);
    assert.equal((await f.step(bind(proof(route, 12001, 3), 12002))).accepted, false);
  }
});

test("a stop before bind or lost clock continuity fences delayed grants", async () => {
  const f = modelAdapter(route);
  assert.equal((await f.step({ op: "stop", ...at(25, 5) })).state, "retired");
  assert.equal((await f.step(bind(proof(), 31))).accepted, false);
  assert.equal((await f.step(bind(proof(route, 30, 1, 2), 32, 2))).accepted, false);
  assert.equal((await f.step(bind(proof(route, 31, 1, 2), 33, 2))).accepted, true);
  await f.step({ op: "tick", ...at(34, 251, 2) });
  assert.equal((await f.step(bind(proof(route, 50, 1, 3), 52, 3))).accepted, false);
  assert.equal((await f.step(bind(proof(route, 51, 1, 3), 53, 3))).accepted, false);
  assert.equal((await f.step(bind(proof(route, 54, 1, 3), 55, 3))).accepted, true);
});

test("drain fence, generation replay, pressure and permanent shutdown", async () => {
  const f = modelAdapter(route);
  await f.step(bind());
  for (let i = 1; i <= 64; i++) assert.ok((await f.step(queue(0, i))).accepted);
  assert.equal((await f.step(queue(0, 65))).accepted, false);
  assert.equal((await f.step(send(1, 10))).drainBy, 14);
  await f.step({ op: "stop", ...at(2) });
  for (const time of [10, 14])
    assert.equal((await f.step(bind(proof(route, time, 1, 2), time, 2))).accepted, false);
  assert.ok((await f.step(bind(proof(route, 16, 1, 2), 17, 2))).accepted);
  assert.equal((await f.step(queue(18, 66))).accepted, false);
  assert.equal((await f.step({ op: "stop", ...at(19) })).accepted, false);
  const done = await f.step({ op: "shutdown", ...at(20, 0, 2) });
  assert.deepEqual([done.state, done.pending, done.bytes, done.cutoff], ["closed", 0, 0, 0]);
  assert.equal((await f.step(bind(proof(route, 21, 1, 3), 21, 3))).accepted, false);
});

test("continuous partition challenges in both directions continue through +15 s", async () => {
  for (const leg of ["udp", "turn-udp", "turn-tls"] as const)
    for (const reverse of [false, true]) {
      const r = {
        ...route,
        leg,
        source: reverse ? ("audio" as const) : ("video" as const),
        publisher: reverse ? route.subscriber : route.publisher,
        subscriber: reverse ? route.publisher : route.subscriber,
      };
      const result = await replay(modelAdapter, r, partition(proof(r), r.source, tail));
      // 500 originals and 100 repairs. Deny 301 subsequent pairs and three replays.
      assert.deepEqual(result, { steps: 1807, handoffs: 600, denied: 605 });
    }
});

test("driver detects a faulty adapter and still closes it, rejects dirty shutdown", async () => {
  let stopped = false;
  await assert.rejects(
    replay(
      (r) => {
        const base = modelAdapter(r);
        return {
          async step(c) {
            const snapshot = await base.step(c);
            if (c.op === "shutdown") stopped = true;
            return c.op === "tick" ? { ...snapshot, accepted: true } : snapshot;
          },
        };
      },
      route,
      [bind(), { op: "tick", ...at(10000) }],
    ),
    /accepted mismatch/,
  );
  assert.ok(stopped);
  await assert.rejects(
    replay(
      (r) => {
        const base = modelAdapter(r);
        return {
          async step(c) {
            const snapshot = await base.step(c);
            return c.op === "shutdown" ? { ...snapshot, bytes: 1 } : snapshot;
          },
        };
      },
      route,
      [bind(), queue(0, 1)],
    ),
    /incomplete shutdown/,
  );
});

test("independent observation accounting rejects ambiguous, missing, delayed and misrouted counters", () => {
  const worker = { lane: 5, tap: "worker", counter: 7, time: 9900, uncertainty: 1 } as const;
  const relay = { ...worker, tap: "relay", time: 9998 } as const;
  const w: Window = {
    lane: 5,
    leg: "turn-tls",
    revokedAt: 100,
    through: 15000,
    continuous: true,
    dropped: 0,
    expected: [{ counter: 7, earliest: 9800, latest: 9999, before: 10000 }],
    observed: [relay, worker],
  };
  assert.deepEqual(reconcile(w), { accounted: 2, smallestMargin: 1 });
  assert.deepEqual(reconcile({ ...w, leg: "udp", observed: [worker] }), {
    accounted: 1,
    smallestMargin: 99,
  });
  for (const fault of [
    { through: 14999 },
    { dropped: 1 },
    { continuous: false },
    { expected: [] },
    { expected: [...w.expected, ...w.expected] },
    { observed: [worker] },
    { observed: [relay, relay, worker] },
    { observed: [worker, { ...relay, lane: 6 }] },
    { observed: [worker, { ...relay, time: 9880 }] },
    { observed: [worker, { ...relay, uncertainty: 251 }] },
    { observed: [worker, { ...relay, time: 9999 }] },
    {
      observed: [worker, { ...relay, time: 10099 }],
      expected: [{ counter: 7, earliest: 9800, latest: 11000, before: 12000 }],
    },
  ])
    assert.throws(() => reconcile({ ...w, ...fault }));
});

test("the driver supplies expected bounds independently of the witness feed", async () => {
  const expected: Array<Window["expected"][number]> = [];
  await replay(
    modelAdapter,
    route,
    [bind(), queue(8000, 1), send(8001), { op: "stop", ...at(8100) }],
    (generation, item) => {
      assert.equal(generation, 1);
      expected.push(item);
    },
  );
  assert.deepEqual(expected, [{ counter: 1, earliest: 8001, latest: 8004, before: 10000 }]);
  const w = {
    lane: 1,
    leg: "udp",
    revokedAt: 8100,
    through: 18100,
    continuous: true,
    dropped: 0,
    expected,
  } as const;
  const sample = { lane: 1, tap: "worker", counter: 1, time: 8003, uncertainty: 1 } as const;
  assert.equal(reconcile({ ...w, observed: [sample] }).smallestMargin, 1996);
  assert.throws(
    () => reconcile({ ...w, observed: [{ ...sample, time: 8004 }] }),
    /downstream bound/,
  );
});
