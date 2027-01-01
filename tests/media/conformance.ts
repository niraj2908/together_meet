import {
  type Command,
  type ForwardingAdapter,
  type Leg,
  modelAdapter,
  type Pair,
  type Route,
  type Snapshot,
  type Tail,
} from "./forwarding.ts";

// ADR-0010's partition cell. The link drops at 50 ms, the primary revokes at
// 100 ms and stop messages are lost. A reply validated at zero arrives at 9 s.
// A virtual-clock driver must keep exercising the route beyond reconnect.
export function partition(pair: Pair, kind: Route["source"], tail: Tail): Command[] {
  const at = (now: number) => ({ clock: { now, uncertainty: 1, continuous: true }, generation: 1 });
  const delayed = {
    publish: { ...pair.publish, sequence: pair.publish.sequence + 1 },
    subscribe: { ...pair.subscribe, sequence: pair.subscribe.sequence + 1 },
  };
  const commands: Command[] = [{ op: "bind", pair, ...at(0) }];
  let counter = 0;
  const offer = (kind: "audio" | "video" | "repair", now: number) =>
    commands.push(
      {
        op: "queue",
        kind,
        bytes: 160,
        counter: ++counter,
        tail,
        ...at(now),
      },
      { op: "dispatch", tail, ...at(now + 1) },
    );
  for (let t = 0; t <= 15000; t += 20) {
    if (t === 9000 || t === 12000) {
      commands.push(
        { op: "renew", pair: delayed, ...at(t) },
        { op: "renew", pair: delayed, ...at(t) },
      );
    }
    offer(kind, t);
    // Same cadence as the R1 counter probe, distinct ID for each repair.
    if (t % 100 === 80) offer("repair", t + 1);
  }
  return commands;
}

// The candidate receives only the installed scope and commands, never expected
// results. This checks control/queue behavior even without wire instrumentation.
export type AdapterFactory = (route: Route) => ForwardingAdapter | Promise<ForwardingAdapter>;
export async function replay(
  factory: AdapterFactory,
  route: Route,
  commands: readonly Command[],
  onExpected?: (generation: number, item: Expected) => void,
) {
  const endCommand = commands.at(-1);
  if (!endCommand || commands.length > 4096) throw new Error("invalid replay size");
  const reference = modelAdapter(route);
  const candidate = await factory(structuredClone(route));
  let handoffs = 0;
  let denied = 0;
  let last: Snapshot | undefined;
  let end: Snapshot;
  try {
    for (const [index, command] of commands.entries()) {
      const expected = await reference.step(command);
      const actual = await candidate.step(structuredClone(command));
      for (const key of [
        "state",
        "generation",
        "accepted",
        "pending",
        "bytes",
        "cutoff",
        "drainBy",
      ] as const) {
        if (actual[key] !== expected[key]) throw new Error(`step ${index}: ${key} mismatch`);
      }
      if (
        (actual.handoff === null) !== (expected.handoff === null) ||
        actual.handoff?.counter !== expected.handoff?.counter ||
        actual.handoff?.latest !== expected.handoff?.latest ||
        actual.handoff?.before !== expected.handoff?.before
      )
        throw new Error(`step ${index}: handoff mismatch`);
      if (expected.handoff) {
        handoffs++;
        onExpected?.(expected.generation, {
          ...expected.handoff,
          earliest: Math.max(0, command.clock.now - command.clock.uncertainty),
        });
      }
      if (!actual.accepted) denied++;
      last = expected;
    }
  } finally {
    end = await candidate.step({
      op: "shutdown",
      clock: endCommand.clock,
      generation: last?.generation ?? 0,
    });
  }
  if (
    end.state !== "closed" ||
    end.pending !== 0 ||
    end.bytes !== 0 ||
    end.handoff !== null ||
    end.cutoff !== 0 ||
    end.drainBy !== (last?.drainBy ?? 0)
  )
    throw new Error("incomplete shutdown");
  return { steps: commands.length, handoffs, denied };
}

// Relative integer ms on the primary timeline. One bounded window per route
// generation. A repair or repeated wire copy needs its own expected number.
// A receiver timestamp or a worker's own send log is not an egress observation.
type Expected = { counter: number; earliest: number; latest: number; before: number };
type Observation = {
  lane: number;
  counter: number;
  tap: "worker" | "relay";
  time: number;
  uncertainty: number;
};
export type Window = {
  // Unique for this direction, route and generation in the fixture.
  lane: number;
  leg: Leg;
  revokedAt: number;
  through: number;
  continuous: boolean;
  dropped: number;
  expected: readonly Expected[];
  observed: readonly Observation[];
};

const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function reconcile(w: Window) {
  if (
    !valid(w.lane) ||
    !["udp", "turn-udp", "turn-tls"].includes(w.leg) ||
    !valid(w.revokedAt) ||
    !valid(w.through) ||
    w.through < Math.max(15000, w.revokedAt + 10000) ||
    w.continuous !== true ||
    w.dropped !== 0 ||
    !w.expected.length ||
    w.expected.length > 4096 ||
    w.observed.length > 8192
  )
    throw new Error("incomplete observation");
  const missing = new Map<string, Expected>();
  for (const item of w.expected) {
    if (
      !valid(item.counter) ||
      !item.counter ||
      !valid(item.earliest) ||
      !valid(item.before) ||
      !valid(item.latest) ||
      item.latest < item.earliest ||
      item.latest >= item.before ||
      missing.has(`worker:${item.counter}`)
    )
      throw new Error("ambiguous stimulus");
    missing.set(`worker:${item.counter}`, item);
    if (w.leg !== "udp") missing.set(`relay:${item.counter}`, item);
  }
  let smallestMargin = Infinity;
  const workerFirst = new Map<number, number>();
  const relayLast = new Map<number, number>();
  for (const o of w.observed) {
    const key = `${o.tap}:${o.counter}`;
    const item = missing.get(key);
    if (
      !item ||
      o.lane !== w.lane ||
      !valid(o.counter) ||
      !valid(o.time) ||
      !valid(o.uncertainty) ||
      o.uncertainty > 250 ||
      o.time - o.uncertainty < item.earliest ||
      o.time + o.uncertainty > w.through
    )
      throw new Error("unmatched or uncertain emission");
    const margin = Math.min(w.revokedAt + 10000, item.before) - (o.time + o.uncertainty);
    if (margin <= 0) throw new Error("cutoff not established");
    if (o.time + o.uncertainty > item.latest) throw new Error("downstream bound exceeded");
    if (o.tap === "worker") workerFirst.set(o.counter, o.time - o.uncertainty);
    else relayLast.set(o.counter, o.time + o.uncertainty);
    smallestMargin = Math.min(smallestMargin, margin);
    missing.delete(key);
  }
  if (missing.size) throw new Error("missing emission");
  for (const [counter, last] of relayLast) {
    if ((workerFirst.get(counter) ?? Infinity) > last) throw new Error("impossible relay order");
  }
  return { accounted: w.observed.length, smallestMargin };
}
