import assert from "node:assert/strict";
import test from "node:test";
import { Dispatch } from "./media/dispatch.ts";
import { ShadowPath } from "./media/lease.ts";
import { cohort } from "./media/model.ts";

test("a room drains by urgency, never admits a 33rd job or queues a stop behind pending reads", async () => {
  const d = new Dispatch(() => 0),
    block = Promise.withResolvers<void>();
  const hold = () => block.promise;
  const log: string[] = [];
  const work = (label: string) => async () => {
    log.push(label);
  };
  const active = d.submit("a", "sync", 100, hold);
  const pending = Array.from({ length: 28 }, () => d.submit("a", "sync", 100, work("read")));
  pending.push(d.submit("a", "renew", 90, work("late")), d.submit("a", "renew", 80, work("early")));
  await assert.rejects(d.submit("a", "sync", 100, hold), /overload/);
  pending.push(d.submit("a", "stop", 400, work("stop")));
  assert.equal(d.outstanding, 32);
  await assert.rejects(d.submit("b", "stop", 400, hold), /overload/);
  block.resolve();
  await Promise.all([active, ...pending]);
  assert.deepEqual(log.slice(0, 3), ["stop", "early", "late"]);
  assert.equal(log.length, 31);
  assert.equal(d.outstanding, 0);
});

test("fourth slot serves a cutoff across rooms and rejection releases its lane", async () => {
  const d = new Dispatch(() => 0),
    release = Promise.withResolvers<void>();
  const active = ["a", "b", "c", "d"].map((r) => d.submit(r, "sync", 100, () => release.promise));
  assert.equal(d.peak, 1);
  await assert.rejects(
    d.submit("e", "stop", 50, async () => {
      throw Error("commit failed");
    }),
    /commit failed/,
  );
  await d.submit("e", "stop", 70, async () => {});
  release.resolve();
  await Promise.all(active);
  assert.equal(d.outstanding, 0);
});

// Synthetic high fan-out cost is modeled per destination. Never build or send
// a frame. Compare a single FIFO with four descriptors reserved for speech.
function keyframe(priority: boolean, phase: number) {
  const clock = (now: number) => ({ now, continuous: true, uncertainty: 1 });
  const path = (binding: string) =>
    new ShadowPath({ binding, sequence: 1, validated: 0, until: 10000 }, clock(0));
  const video = path("video"),
    audio = path("audio");
  const pending: { speech: boolean; at: number }[] = [];
  let delivered = 0,
    worst = 0,
    peak = 0;
  const offer = (speech: boolean, at: number) => {
    if (pending.length >= 64 || (priority && !speech && video.pending >= 60)) return;
    const stream = speech ? audio : video;
    if (stream.enqueue(speech ? "audio" : "video", speech ? 160 : 1000, clock(at), 1))
      pending.push({ speech, at });
    peak = Math.max(peak, pending.length);
  };
  for (let i = 0; i < 120; i++) offer(false, 0);
  for (let ms = 0; ms < 250; ms++) {
    if (ms % 20 === 0) offer(true, ms);
    // Artificial bottleneck, one service opportunity every two milliseconds.
    if (!pending.length || ms % 2 !== phase) continue;
    const first = priority ? pending.findIndex((p) => p.speech) : -1;
    const [p] = pending.splice(Math.max(0, first), 1);
    assert.ok(p);
    const allowed = (p.speech ? audio : video).dequeue(clock(ms), 1);
    if (p.speech && allowed) {
      delivered++;
      worst = Math.max(worst, ms - p.at);
    }
    assert.equal(video.pending + audio.pending, pending.length);
  }
  assert.equal(pending.length, 0);
  return { delivered, worst, peak };
}

for (const seed of [17, 41, 73]) {
  test(`seed ${seed}: bounded keyframe pressure protects existing speech`, () => {
    const phase = (seed >>> 2) % 2;
    const fifo = keyframe(false, phase),
      priority = keyframe(true, phase);
    assert.equal(fifo.peak, 64);
    assert.ok(fifo.delivered < 13 && fifo.worst > 80);
    assert.deepEqual(priority, { delivered: 13, worst: phase, peak: 61 });
  });

  test(`seed ${seed}: simultaneous renewal overload denies excess and drains for the next slot`, async () => {
    for (const rooms of [1, 2, 3] as const) {
      const d = new Dispatch(() => seed);
      const wave = (count: number) =>
        Promise.allSettled(
          Array.from({ length: count }, (_, i) =>
            d.submit(String((i + seed) % rooms), "renew", seed + 100, async () => {}),
          ),
        );
      const burst = await wave(rooms * 100);
      assert.equal(burst.filter((j) => j.status === "fulfilled").length, 31);
      for (const j of burst)
        if (j.status === "rejected") assert.match(j.reason.message, /overload/);
      for (let i = 0; i < 20; i++)
        assert.ok((await wave(5 * rooms)).every((j) => j.status === "fulfilled"));
      assert.equal(d.outstanding, 0);
    }
  });
  test(`seed ${seed}: expiry in the lane rejects without running a stale read`, async () => {
    for (const delta of [-1, 0, 1]) {
      let now = seed,
        ran = false;
      const d = new Dispatch(() => now),
        gate = Promise.withResolvers<void>();
      const busy = d.submit("same", "sync", now + 100, () => gate.promise);
      await Promise.resolve();
      const read = d.submit("same", "sync", now + 100, async () => {
        ran = true;
      });
      now += 100 + delta;
      gate.resolve();
      if (delta < 0) await read;
      else await assert.rejects(read, /deadline/);
      await busy;
      assert.equal(ran, delta < 0);
      assert.equal(d.outstanding, 0);
    }
  });
  test(`seed ${seed}: staggered lease demand, constrained placement and missed renewals`, () => {
    for (const rooms of [1, 2, 3] as const) {
      const loads = Array<number>(20).fill(0);
      for (let r = 0; r < rooms; r++)
        for (let i = 0; i < 100; i++) {
          const slot = (i * 7 + seed + 3 * r) % 20;
          loads[slot] = (loads[slot] ?? 0) + 1;
        }
      assert.equal(loads.reduce((s, x) => s + x, 0) / 4, cohort(rooms).leases);
      assert.ok(loads.every((count) => count === 5 * rooms));
      assert.equal(cohort(rooms).waitExcess > 0, rooms > 1);
    }
    const clock = (now: number) => ({ now, continuous: true, uncertainty: seed });
    const p = { binding: "route", sequence: 1, validated: 0, until: 60000 };
    const guard = new ShadowPath(p, clock(0));
    assert.ok(guard.renew({ ...p, sequence: 2, validated: 4000 }, clock(4100)));
    assert.ok(!guard.renew({ ...p, sequence: 3, validated: 3999 }, clock(4200)));
    assert.ok(
      !guard.renew({ ...p, sequence: 3, validated: 8000, binding: "obsolete" }, clock(8000)),
    );
    assert.ok(guard.enqueue("repair", 128, clock(14000 - seed - 10), 1));
    assert.ok(!guard.dequeue(clock(14000 - seed - 1), 1));
    assert.equal(guard.pending, 0);
  });
}
