// Offline only. Rates describe offered wire demand, never delivered RTP.
import { Adaptive, type Demand, type Feedback, layers } from "../../apps/web/src/media/adaptive.ts";
import { fits, wireCost } from "../../apps/web/src/media/quality.ts";
import { cells, typical } from "./model.ts";

const profiles = {
  A: [30, 5, 0.1],
  B: [80, 10, 0.5],
  C: [180, 35, 3],
  D: [450, 80, 10],
  Eup: [110, 20, 1],
  Edown: [110, 20, 1],
  F: [100, 15, 0.5],
} as const;
type Cell = keyof typeof cells;
const order: Cell[] = ["B", "Eup", "Edown", "C", "D", "F", "A"];
export function conditions(second: number, side: "send" | "receive") {
  const time = second % 900;
  const cell = time < 60 ? "A" : (order[Math.floor((time - 60) / 120)] ?? "A");
  const elapsed = time < 60 ? time : (time - 60) % 120;
  const [rtt, jitter, loss] = profiles[cell];
  // Half the link is consumed in both directions during the middle minute of F.
  const share = cell === "F" && elapsed >= 30 && elapsed < 90 ? 0.5 : 1;
  const link = cells[cell][side === "send" ? 0 : 1] * share;
  return { cell, link, rtt, jitter, loss, elapsed };
}

export function feedback(second: number, side: "send" | "receive"): Feedback {
  const { cell, link, loss, rtt, jitter, elapsed } = conditions(second, side);
  // The link cap is an immediate hard limit. Report a blackout only at
  // the first 2 s tick after it happened, never before its onset.
  const burst = cell === "F" && (elapsed % 15 === 1 || elapsed % 15 === 2);
  return {
    at: second * 1000,
    native: null,
    link,
    loss: burst ? 12.5 : loss,
    rtt,
    jitter,
    gap: burst ? 250 : 0,
    concealed: 0,
    drops: 0,
    cpuLimited: false,
    risingQueue: false,
    delivered: true,
  };
}

export function scenario(n: number, voices: number): Demand {
  return {
    mode: "balanced",
    maxHeight: 720,
    audioSlots: 4,
    videoSlots: 4,
    qualified: true,
    voices: Array.from({ length: voices }, (_, i) => ({ id: String(i), kbps: 24, talking: true })),
    tiles: Array.from({ length: Math.min(4, n - 1) }, (_, i) => ({
      id: String(i),
      height: i ? 180 : 720,
    })),
  };
}

// Two talkers each hear one remote voice. N-2 other people hear both.
// Model subscription caps assuming every requested layer exists at the SFU.
export function cost(n: number) {
  const fixed = typical(n).sfuGB;
  let sum = 0,
    missing = 0;
  for (const [people, mics] of [
    [2, 1],
    [n - 2, 2],
  ] as const) {
    if (!people) continue;
    const engine = new Adaptive("receive");
    engine.enable("test");
    const d = scenario(n, mics);
    for (let second = 0; second < 2400; second += 2) {
      const plan = engine.decide(second * 1000, "test", d, feedback(second, "receive"));
      if (!plan) throw Error("fixture lost");
      sum += plan.wireKbps * people * 2;
      missing += plan.omitted * people * 2;
    }
  }
  const adaptive = sum / 8e6;
  const omittedGB = (missing * wireCost(24, 1, 0)) / 8e9;
  return {
    n,
    fixed,
    adaptive,
    omittedGB,
    videoSaved: fixed - adaptive - omittedGB,
    fixedMB: (fixed * 1000) / (40 * n),
    adaptiveMB: (adaptive * 1000) / (40 * n),
  };
}

export type Sizes = ReadonlyMap<number, readonly number[]>;

// One receiver/direction. Synthetic byte queues, no packet contents.
// 10 ms service slots, speech before video, one loss draw per offered
// speech marker. Jitter perturbs modeled arrival, never the native estimator.
export function replay(
  seed: number,
  side: "send" | "receive",
  bufferMs: 100 | 500,
  sizes?: Sizes,
  fixed = false,
) {
  const engine = new Adaptive(side);
  engine.enable("test");
  const demand = scenario(2, 1);
  let rng = seed;
  const random = () => {
    rng = (48271 * rng) % 2147483647;
    return rng / 2147483647;
  };
  const arrivals: { at: number; bytes: number; drop: boolean; jitter: number }[] = [];
  let video = 0,
    peak = 0,
    offered = 0,
    lost = 0,
    omitted = 0,
    belowFloor = 0,
    narrowerPossible = 0,
    starved = 0,
    heard = 0,
    spill = 0;
  let last = 0,
    changes = 0,
    reversals = 0,
    lastSign = 0,
    firstBack = -1,
    blackout = -1,
    recovery = 0;
  let maxArrival = 0,
    drained = -1,
    blocked = 0,
    burstCount = 0,
    restored = 0;
  const heights: Partial<Record<Cell, number>> = {};
  for (let second = 0; second < 900; second += 2) {
    const { link, cell, elapsed, rtt, loss, jitter } = conditions(second, side);
    const d = engine.decide(second * 1000, "test", demand, feedback(second, side));
    if (!d) throw Error("invalid trace authority");
    const layer = fixed ? layers[2] : d.video[0]?.layer;
    const height = layer?.height ?? 0;
    heights[cell] = height;
    if (last !== height) {
      changes++;
      const sign = Math.sign(height - last);
      if (lastSign && sign !== lastSign) reversals++;
      lastSign = sign;
      last = height;
    }
    if (second >= 780 && height && firstBack < 0) firstBack = second - 780;
    const service = ((link - 16) * 10) / 8;
    const maxQueue = Math.min(256 * 1024, (service * bufferMs) / 10);
    const voice = sizes?.get(0);
    const frames = sizes?.get(height);
    for (let tick = 0; tick < 200; tick++) {
      const at = second * 1000 + tick * 10;
      const cycle = (elapsed * 1000 + tick * 10) % 15000;
      const outage = cell === "F" && cycle < 250;
      if (outage && !cycle) {
        blackout = at + 250;
        burstCount++;
      }
      if (tick % 2 === 0) {
        offered++;
        const drop = random() * 100 < loss,
          offset = (random() * 2 - 1) * jitter;
        const bytes = ((voice?.[tick / 2] ?? 60) + 100) * 1.15;
        if (!fixed && !d.voices.length) {
          omitted++;
          if (!fits(link, null, 16, 1, 0)) belowFloor++;
          else if (!fits(link, null, 24, 1, 0)) narrowerPossible++;
        } else if (outage) blocked++;
        else if (arrivals.length >= 6 || arrivals.reduce((n, a) => n + a.bytes, bytes) > maxQueue)
          starved++;
        else arrivals.push({ at, bytes, drop, jitter: offset });
      }
      if (layer) {
        const index = Math.floor((tick * layer.fps) / 100);
        if (tick === 0 || index !== Math.floor(((tick - 1) * layer.fps) / 100)) {
          const bytes = frames?.[index] ?? (layer.kbps * 125) / layer.fps;
          video += (bytes + 100 * Math.ceil(bytes / 1000)) * 1.15;
        }
      }
      const audio = arrivals.reduce((total, a) => total + a.bytes, 0);
      const room = Math.max(0, maxQueue - audio);
      if (video > room) {
        spill += video - room;
        video = room;
      }
      peak = Math.max(peak, Math.ceil(audio + video));
      let credit = outage ? 0 : service;
      while (arrivals.length) {
        const next = arrivals[0];
        if (!next) break;
        if (at - next.at >= 120) {
          starved++;
          arrivals.shift();
          continue;
        }
        const take = Math.min(next.bytes, credit);
        next.bytes -= take;
        credit -= take;
        if (next.bytes > 0) break;
        arrivals.shift();
        if (next.drop) lost++;
        else {
          heard++;
          const delay = at + 10 - next.at + rtt / 2 + next.jitter;
          maxArrival = Math.max(maxArrival, Math.ceil(delay));
          if (blackout >= 0 && at >= blackout) {
            restored++;
            recovery = Math.max(recovery, Math.ceil(at + 10 + rtt / 2 + next.jitter - blackout));
            blackout = -1;
          }
        }
      }
      video = Math.max(0, video - credit);
      if (cell === "F" && elapsed >= 90 && drained < 0 && !video && !arrivals.length)
        drained = (elapsed - 90) * 1000 + tick * 10;
    }
  }
  return {
    seed,
    side,
    bufferMs,
    offered,
    heard,
    omitted,
    belowFloor,
    narrowerPossible,
    otherDenial: omitted - belowFloor - narrowerPossible,
    lost,
    blocked,
    starved,
    remaining: arrivals.length,
    heights,
    changes,
    reversals,
    peak,
    spill: Math.ceil(spill),
    maxArrival,
    firstBack,
    burstCount,
    restored,
    recovery,
    drained,
  };
}
