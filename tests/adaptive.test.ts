import assert from "node:assert/strict";
import test from "node:test";
import { Adaptive, type Demand, type Feedback } from "../apps/web/src/media/adaptive.ts";
import { fits, wire } from "../apps/web/src/media/quality.ts";
import { cells } from "./media/model.ts";
import { cost, feedback, replay, scenario } from "./media/trace.ts";

const basic = scenario(2, 1);
const at = (ms: number, patch: Partial<Feedback> = {}): Feedback => ({
  ...feedback(0, "receive"),
  at: ms,
  ...patch,
});
function harness(side: "receive" | "send" = "receive") {
  const engine = new Adaptive(side);
  engine.enable("current");
  let now = 0;
  const step = (d = basic, f: Partial<Feedback> | null = {}, ms = 2000) => {
    now += ms;
    const result = engine.decide(now, "current", d, f && at(now, f));
    assert.ok(result);
    return result;
  };
  const run = (n: number, d = basic, f: Partial<Feedback> = {}) => {
    let p = step(d, f);
    for (let i = 1; i < n; i++) p = step(d, f);
    return p;
  };
  return { step, run, engine };
}
test("F reports completed outages, never future blackouts", () => {
  const gap = (elapsed: number) => feedback(660 + elapsed, "send").gap;
  assert.deepEqual([0, 2, 14, 16, 28, 30, 32, 118].map(gap), [0, 250, 0, 250, 0, 0, 250, 0]);
});
test("frequent telemetry cannot freeze the smoothed budget or accelerate upgrades", () => {
  const { step } = harness();
  assert.equal(step(basic, { native: 0 }).voices.length, 0);
  assert.equal(step(basic, { native: 2000 }, 1000).voices.length, 0);
  assert.equal(step(basic, { native: 2000 }, 1000).voices.length, 1);
  // Last audio denial at 3 s, so the first eligible step is at 23 s.
  for (let i = 1; i < 19; i++) assert.equal(step(basic, { native: 2000 }, 1000).video.length, 0);
  assert.equal(step(basic, { native: 2000 }, 1000).video.length, 1);
});
test("no grant inferred, explicit stop, stale generation and reversed clocks latch off", () => {
  const engine = new Adaptive("send");
  assert.equal(engine.decide(0, "x", basic, at(0)), null);
  for (const fault of [null, "old", "x"]) {
    engine.enable("x");
    assert.equal(engine.decide(100, "x", basic, at(100))?.voices.length, 1);
    assert.equal(engine.decide(fault === "x" ? 99 : 101, fault, basic, at(100)), null);
    assert.equal(engine.decide(200, "x", basic, at(200)), null);
  }
  engine.enable("x");
  engine.stop();
  assert.equal(engine.decide(2000, "x", basic, at(2000)), null);
  engine.enable("y");
  assert.equal(
    engine.decide(4000, "y", { ...basic, voices: [], tiles: [] }, at(4000))?.wireKbps,
    0,
  );
});
test("mode, qualification and simultaneous encoder ceilings cap demand", () => {
  const demand: Demand = {
    ...scenario(5, 1),
    tiles: [1080, 180, 360, 720].map((height, i) => ({ id: String(i), height })),
    mode: "high",
    maxHeight: 1080,
    videoSlots: 5,
    effectRequested: true,
    effectHeadroom: true,
  };
  const { step, run } = harness("send");
  const full = run(80, demand);
  assert.deepEqual(
    full.video.map((v) => [v.layer.height, v.layer.fps]),
    [
      [1080, 30],
      [180, 10],
      [360, 15],
    ],
  );
  assert.ok(full.effect);
  assert.ok(!step(demand, { cpuLimited: true }).effect);
  const low = step({ ...demand, lowPower: true });
  assert.deepEqual(
    low.video.map((v) => v.layer.height),
    [180],
  );
  assert.deepEqual(step({ ...demand, mode: "voice" }, null, 1).video, []);
  for (const [mode, expected] of [
    ["balanced", [720, 180]],
    ["saver", [180]],
    ["voice", []],
  ] as const)
    assert.deepEqual(
      harness("send")
        .run(70, { ...demand, mode })
        .video.map((t) => t.layer.height),
      expected,
    );
  assert.deepEqual(
    harness()
      .run(60, { ...demand, qualified: false })
      .video.map((v) => v.layer.height),
    [360],
  );
  const crowd = {
    ...demand,
    videoSlots: 99,
    tiles: Array.from({ length: 99 }, (_, i) => ({ id: String(i), height: 1080 })),
  };
  const tiles = harness().run(220, crowd).video;
  assert.equal(tiles.length, 9);
  assert.ok(tiles.slice(1).every((t) => t.layer.height === 360));
});
test("one direction can collapse without raising or suspending its peer", () => {
  const up = harness("send"),
    down = harness();
  up.run(30);
  down.run(30);
  assert.equal(up.step(basic, { link: 96 }).wireKbps, 0);
  assert.equal(down.step().video[0]?.layer.height, 720);
  assert.equal(down.step(basic, { link: 180 }).video.length, 0);
  assert.equal(up.step(basic, { link: 180 }).voices.length, 1);
  assert.equal(up.step(basic, { link: 0 }).voices.length, 0);
  assert.equal(up.step(basic, null, 8000).voices.length, 0);
});
test("independent wire and native limits, lower EWMA, conservative unknown capacity", () => {
  assert.ok(fits(100.5, 20, 16, 1, 0));
  assert.ok(!fits(100.4999, 20, 16, 1, 0));
  assert.ok(!fits(100.5, 19.9999, 16, 1, 0));
  const { step } = harness();
  assert.equal(step(basic, { native: 10 }).voices.length, 0);
  assert.equal(step(basic, { native: 60 }).voices.length, 0);
  assert.equal(step(basic, { native: 60 }).voices.length, 1);
  const trial = harness().run(60, scenario(5, 2), { link: null, native: null });
  assert.equal(trial.voices.length, 1);
  assert.deepEqual(
    trial.video.map((t) => t.layer.height),
    [180],
  );
  assert.equal(step({ ...basic, controlKbps: 100 }, { link: 150 }).voices.length, 0);
});
test("accessibility before presentation, active speaker dwell, reflow and hidden tile removal", () => {
  const { run, step } = harness();
  const d: Demand = {
    ...basic,
    tiles: [
      { id: "a", height: 180 },
      { id: "b", height: 180, activeMs: 599 },
    ],
  };
  assert.equal(run(15, d).video[0]?.id, "a");
  const b = {
    ...d,
    tiles: [
      { id: "a", height: 180 },
      { id: "b", height: 180, activeMs: 600 },
    ],
  };
  assert.equal(step(b).video[0]?.id, "b");
  assert.equal(step(d, null, 2999).video[0]?.id, "b");
  assert.equal(step(d, null, 1).video[0]?.id, "a");
  const pinned = {
    ...d,
    tiles: [
      { id: "pin", height: 100, pinned: true },
      { id: "sign", interpreter: true, height: 140, scale: 2 },
    ],
  };
  assert.equal(step(pinned).video[0]?.id, "sign");
  assert.equal(step({ ...pinned, videoSlots: 0 }, null, 0).interpreterUnavailable, true);
  assert.equal(run(25, pinned).video[0]?.layer.height, 360);
  const hidden = (hiddenMs: number) => ({
    ...basic,
    tiles: [{ id: "sign", height: 140, hiddenMs }],
  });
  assert.equal(step(hidden(999)).video.length, 1);
  assert.equal(step(hidden(1000), null, 1).video.length, 0);
  const grid = {
    ...scenario(5, 1),
    tiles: Array.from({ length: 4 }, (_, i) => ({ id: String(i), height: 180 })),
  };
  assert.equal(run(50, grid).video.length, 4);
  assert.equal(step(scenario(5, 1)).video[0]?.layer.height, 180);
});
test("speech choices reserve overlap, honor the quiet guard and identify a manual single-slot gap", () => {
  const { step } = harness();
  const d = {
    ...scenario(6, 2),
    audioSlots: 2,
    voices: ["a", "b", "c"].map((id) => ({ id, kbps: 24 as const })),
  };
  assert.deepEqual(step(d).voices, ["a"]);
  const swap = (quietMs: number) => ({
    ...d,
    voices: [
      { id: "b", selected: true, kbps: 24 as const },
      { id: "a", quietMs, kbps: 24 as const },
      { id: "c", next: true, kbps: 24 as const },
    ],
  });
  assert.deepEqual(step(swap(299)).voices, ["b", "a"]);
  assert.deepEqual(step(swap(300)).voices, ["b", "c"]);
  const manual = step({ ...d, audioSlots: 1 });
  assert.ok(manual.audioGap && manual.limited);
  assert.equal(manual.omitted, 2);
  const muted = step({ ...d, audioSlots: 0 }, null, 10);
  assert.equal(muted.wireKbps, 0);
});
test("duplicate voice demand cannot displace speech or underprice a transition", () => {
  const { step } = harness();
  const a = { id: "a", kbps: 32 as const },
    b = { id: "b", kbps: 16 as const };
  const d = { ...basic, tiles: [], audioSlots: 2, voices: [a, a, b] };
  const fit = step(d);
  assert.deepEqual(fit.voices, ["a", "b"]);
  assert.equal(fit.omitted, 0);
  const reserve = step({ ...d, voices: [a, a, b, { ...b, id: "c" }] });
  assert.deepEqual(reserve.voices, ["a"]);
  assert.equal(reserve.omitted, 2);
  assert.equal(reserve.wireKbps, 82.8);
});
test("pressure removes optional work, limits decoders and caps fps before stable recovery", () => {
  const send = harness("send"),
    down = harness();
  const d = { ...scenario(5, 1), effectRequested: true, effectHeadroom: true };
  assert.ok(send.run(60, d).effect);
  assert.equal(down.run(70, d).video.length, 4);
  const reduced = send.step(d, { cpuLimited: true });
  assert.ok(!reduced.effect);
  assert.equal(reduced.video.length, 1);
  assert.equal(reduced.video[0]?.layer.fps, 15);
  assert.equal(down.step(d, { drops: 9 }).video.length, 1);
  assert.equal(send.run(9, d).video[0]?.layer.fps, 15);
  assert.equal(send.step(d).video[0]?.layer.fps, 24);
  const severe = down.step(d, { gap: 300 });
  assert.equal(severe.video.length, 0);
  assert.equal(severe.voices.length, 1);
});
test("narrow Opus needs explicit compatibility and respects both caps and recovery dwell", () => {
  const { step } = harness("send");
  const flexible = { ...basic, voices: [{ id: "v", kbps: 24 as const, allow16: true }] };
  assert.equal(step(basic, { link: 105 }).voices.length, 0);
  assert.equal(step(flexible, { link: 100.49 }).voices.length, 0);
  const low = step(flexible, { link: 100.5 });
  assert.deepEqual(low.narrowVoices, ["v"]);
  assert.equal(low.wireKbps, 64.4);
  for (let i = 0; i < 9; i++) assert.equal(step(flexible, { link: 120 }).wireKbps, 64.4);
  assert.equal(step(flexible, { link: 120 }, 1999).wireKbps, 64.4);
  assert.equal(step(flexible, { link: 120 }, 1).wireKbps, 73.6);
  assert.equal(step(flexible, { link: 120, native: 19.99 }).voices.length, 0);
});
test("loss, gap, decode pressure, delay and recovery thresholds", () => {
  for (const stress of [
    { loss: 3.01 },
    { drops: 8.01 },
    { jitter: 40.01 },
    { cpuLimited: true },
    { rtt: 351, risingQueue: true },
  ]) {
    const { step, run } = harness();
    run(30);
    assert.equal(step(basic, stress).video[0]?.layer.height, 720);
    assert.equal(step(basic, stress).video[0]?.layer.height, 360);
    assert.equal(run(9).video[0]?.layer.height, 360);
    assert.equal(step().video[0]?.layer.height, 720);
  }
  for (const stress of [{ loss: 8.01 }, { gap: 300 }, { concealed: 5.01 }]) {
    const { step, run } = harness();
    run(30);
    assert.equal(step(basic, stress, 1).video.length, 0);
  }
  for (const boundary of [
    { loss: 1 },
    { jitter: 25 },
    { drops: 3 },
    { concealed: 1 },
    { delivered: false },
  ])
    assert.equal(harness().run(12, basic, boundary).video.length, 0);
  const { step, run } = harness();
  run(30);
  for (let i = 0; i < 40; i++)
    assert.equal(step(basic, { loss: i % 2 ? 3.01 : 3, rtt: 400 }).video[0]?.layer.height, 720);
});
test("reflow cannot turn spare bitrate into more decoders during pressure", () => {
  const { run, step } = harness();
  assert.equal(run(30).video.length, 1);
  const grid = {
    ...scenario(5, 1),
    tiles: Array.from({ length: 4 }, (_, i) => ({ id: String(i), height: 180 })),
  };
  assert.equal(step(grid, { jitter: 45 }).video.length, 1);
  assert.equal(step(grid, null, 50).video.length, 1);
  assert.equal(run(10, grid).video.length, 2);
});
test("late, future, duplicate, invalid and absent feedback cannot drive recovery", () => {
  const { step, run } = harness();
  run(30);
  assert.ok(step(basic, { at: 60000 }).missing);
  assert.ok(step(basic, { at: 65000 }).missing);
  assert.equal(step(basic, null).video.length, 0);
  assert.equal(run(11, basic, { drops: Number.NaN }).video.length, 0);
  assert.ok(step(basic, { at: 1 }).missing);
  assert.equal(run(11).video[0]?.layer.height, 180);
  assert.equal(step(basic, {}, 7000).video.length, 0);
});
for (const seed of [17, 41, 73])
  test(`trace ${seed}: budgeted directions, marker accounting and bounded outage recovery`, () => {
    for (const side of ["send", "receive"] as const)
      for (const ms of [100, 500] as const) {
        const r = replay(seed, side, ms);
        assert.equal(r.heard + r.omitted + r.lost + r.blocked + r.starved + r.remaining, r.offered);
        assert.equal(r.heights.D, 0);
        assert.equal(r.heights[side === "send" ? "Eup" : "Edown"], 0);
        assert.equal(r.omitted, 6000);
        assert.equal(r.belowFloor, r.omitted);
        assert.equal(r.otherDenial + r.narrowerPossible, 0);
        assert.equal(r.remaining + r.starved, 0);
        assert.equal(r.burstCount, 8);
        assert.equal(r.restored, r.burstCount);
        assert.ok(
          r.peak <= 256 * 1024 && r.recovery <= 2000 && r.drained >= 0 && r.drained <= 5000,
        );
        assert.ok(r.firstBack >= 0 && r.firstBack <= 30 && r.reversals <= 2);
        const fixed = replay(seed, side, ms, undefined, true);
        assert.ok(fixed.spill > r.spill);
      }
  });
test("remote stream and bandwidth limits through 99 peers and equal-overlap egress accounting", () => {
  for (const pair of [cells.C, cells.D, cells.Eup, cells.Edown])
    for (const link of pair)
      for (const m of [1, 2, 3, 4, 5, 10, 99]) {
        const p = harness().step(scenario(100, m), { link });
        assert.equal(p.voices.length, Math.min(4, m, Math.floor(wire(link) / 73.6)));
        assert.ok(p.wireKbps <= wire(link));
      }
  for (const n of [2, 5, 10, 25, 50, 100]) {
    const x = cost(n);
    assert.ok(x.adaptive > 0 && x.videoSaved > 0 && x.omittedGB > 0);
    assert.ok(
      Math.abs(((x.fixedMB - x.adaptiveMB) * 40 * n) / 1000 - (x.videoSaved + x.omittedGB)) < 1e-9,
    );
  }
});
