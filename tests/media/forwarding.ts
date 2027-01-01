// Test seam only. All identifiers are synthetic. A future adapter must authenticate
// its own control channel and independently derive the installed route from it.
import { type Clock, type Proof, ShadowPath } from "./lease.ts";

export type Leg = "udp" | "turn-udp" | "turn-tls";
type Endpoint = Readonly<{
  member: string;
  device: string;
  sessionEpoch: number;
  membershipRevision: number;
}>;
export type Route = Readonly<{
  region: string;
  root: string;
  room: string;
  roomDeadline: number;
  placement: number;
  ownerEpoch: number;
  policyRevision: number;
  keyEpoch: number;
  publisher: Endpoint;
  subscriber: Endpoint;
  source: "audio" | "video";
  audience: string;
  leg: Leg;
}>;

// 'until' is the primary's minimum of session, owner, contact and policy limits.
// Both decisions cover the same installed route, in opposite roles.
type Decision = Proof & Readonly<{ allowed: boolean; consent: boolean }>;
export type Pair = Readonly<{ publish: Decision; subscribe: Decision }>;
export function scope(r: Route, generation: number, role: keyof Pair) {
  const endpoint = (e: Endpoint) => [e.member, e.device, e.sessionEpoch, e.membershipRevision];
  return JSON.stringify([
    r.region,
    r.root,
    r.room,
    r.roomDeadline,
    r.placement,
    r.ownerEpoch,
    r.policyRevision,
    r.keyEpoch,
    endpoint(r.publisher),
    endpoint(r.subscriber),
    r.source,
    r.audience,
    r.leg,
    generation,
    role,
  ]);
}

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const duration = (n: number | null | undefined): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

// Remaining worst-case residence in ms, including scheduling stalls. No
// measured sample maximum, default zero or unknown transport is a bound.
export type Tail = Readonly<{
  worker: number | null;
  kernelNic: number | null;
  toRelay?: number | null;
  relay?: number | null;
  relayKernelNic?: number | null;
  tlsRetry?: number | null;
}>;
function remaining(leg: Leg, t: Tail) {
  const bounds = [t.worker, t.kernelNic];
  if (leg !== "udp") bounds.push(t.toRelay ?? null, t.relay ?? null, t.relayKernelNic ?? null);
  if (leg === "turn-tls") bounds.push(t.tlsRetry ?? null);
  return bounds.every(duration) ? bounds.reduce((a, b) => a + b, 0) : Infinity;
}

export type Command = Readonly<{ generation: number; clock: Clock }> &
  (
    | { op: "bind" | "renew"; pair: Pair }
    | {
        op: "queue";
        kind: "audio" | "video" | "repair";
        bytes: number;
        counter: number;
        tail: Tail;
      }
    | { op: "dispatch"; tail: Tail }
    | { op: "tick" | "stop" | "shutdown" }
  );

export type Snapshot = Readonly<{
  state: "paused" | "active" | "retired" | "closed";
  generation: number;
  accepted: boolean;
  pending: number;
  bytes: number;
  cutoff: number;
  drainBy: number;
  // This records a handoff to a bounded tail. It cannot witness wire emission.
  handoff: null | { counter: number; before: number; latest: number };
}>;
export interface ForwardingAdapter {
  step(command: Command): Snapshot | Promise<Snapshot>;
}

// One directed route per slot. A changed scope needs a newly provisioned slot.
// Persisting generation fences across process replacement is a primary duty.
export function modelAdapter(route: Route): ForwardingAdapter {
  const { publisher, subscriber, source, leg, roomDeadline } = route;
  const validEndpoint = (e: Endpoint) =>
    !!e.member && !!e.device && positive(e.sessionEpoch) && positive(e.membershipRevision);
  if (
    !route.region ||
    !route.root ||
    !route.room ||
    !route.audience ||
    !validEndpoint(publisher) ||
    !validEndpoint(subscriber) ||
    publisher.member === subscriber.member ||
    ![route.placement, route.ownerEpoch, route.policyRevision, route.keyEpoch, roomDeadline].every(
      positive,
    ) ||
    !["udp", "turn-udp", "turn-tls"].includes(leg) ||
    !["audio", "video"].includes(source)
  )
    throw new Error("invalid synthetic route");
  const installed = { ...route, publisher: { ...publisher }, subscriber: { ...subscriber } };
  let generation = 0;
  let prior: Pair | undefined;
  let path: ShadowPath | undefined;
  let last = 0;
  let latest = 0;
  let retiredAt = -1;
  let drainBy = 0;
  let closed = false;
  let needsAnchor = false;
  let counter = 0;

  function retire() {
    if (path) {
      path.stop();
      retiredAt = Math.max(latest, drainBy);
    }
    path = undefined;
    prior = undefined;
    return false;
  }

  function authorize(c: Command & { pair: Pair }) {
    const opening = c.op === "bind";
    if (opening && (path || !positive(c.generation) || c.generation <= generation)) return false;
    if (!opening && !path) return false;
    const { publish, subscribe } = c.pair;
    let validPair = true;
    for (const role of ["publish", "subscribe"] as const) {
      const p = c.pair[role];
      const prev = prior?.[role];
      if (
        p.binding !== scope(installed, c.generation, role) ||
        !positive(p.sequence) ||
        !duration(p.validated) ||
        !positive(p.until) ||
        p.validated > c.clock.now + c.clock.uncertainty ||
        (prev && (p.sequence <= prev.sequence || p.validated < prev.validated)) ||
        (opening && p.validated <= retiredAt)
      ) {
        validPair = false;
        continue;
      }
      if (p.allowed !== true || p.consent !== true) {
        if (opening) {
          generation = c.generation;
          retiredAt = Math.max(latest, drainBy);
        }
        return retire();
      }
    }
    if (!validPair) return false;
    // Require a complete, newer pair. No partial extension on a stale side.
    const proof = {
      binding: publish.binding,
      sequence: Math.min(publish.sequence, subscribe.sequence),
      validated: Math.min(publish.validated, subscribe.validated),
      until: Math.min(roomDeadline, publish.until, subscribe.until),
    };
    if (opening) {
      if (retiredAt >= 0 && c.clock.now - c.clock.uncertainty <= retiredAt) return false;
      generation = c.generation;
      counter = 0;
      path = new ShadowPath(proof, c.clock);
    } else if (!path?.renew(proof, c.clock)) return retire();
    if (!path?.cutoff) return retire();
    prior = { publish: { ...publish }, subscribe: { ...subscribe } };
    return true;
  }

  return {
    step(c) {
      const { clock } = c;
      let handoff: Snapshot["handoff"] = null;
      function apply() {
        if (closed) return false;
        if (c.op === "shutdown") {
          closed = true;
          retire();
          return true;
        }
        // A trusted stop may arrive before the corresponding bind. Remember
        // that fence even if clock continuity is currently unknown.
        const stop = c.op === "stop" && positive(c.generation) && c.generation >= generation;
        if (stop) generation = c.generation;
        if (
          clock.continuous !== true ||
          !duration(clock.now) ||
          !duration(clock.uncertainty) ||
          clock.uncertainty > 250 ||
          clock.now < last
        ) {
          needsAnchor = true;
          return retire();
        }
        last = clock.now;
        latest = Math.max(latest, last + clock.uncertainty);
        if (needsAnchor || stop) {
          needsAnchor = false;
          retire();
          retiredAt = Math.max(latest, drainBy);
          return stop;
        }
        if (path && !path.fits(clock, 0)) return retire();
        if (c.op === "bind") return authorize(c);
        if (!path || generation !== c.generation) return false;
        if (c.op === "renew") return authorize(c);
        if (c.op === "tick") return true;
        if (c.op === "queue") {
          if (
            (c.kind !== source && c.kind !== "repair") ||
            !positive(c.counter) ||
            c.counter <= counter
          )
            return false;
          if (!path.enqueue(c.kind, c.bytes, clock, remaining(leg, c.tail), c.counter))
            return false;
          counter = c.counter;
          return true;
        }
        if (c.op !== "dispatch") return false;
        const tail = remaining(leg, c.tail);
        const packet = path.take(clock, tail);
        if (!packet) return false;
        const latestSend = clock.now + clock.uncertainty + tail;
        drainBy = Math.max(drainBy, latestSend);
        handoff = {
          counter: packet.counter,
          before: Math.min(packet.cutoff, path.cutoff),
          latest: latestSend,
        };
        return true;
      }
      const accepted = apply();
      if (path && !path.cutoff) retire();
      return {
        state: closed ? "closed" : path ? "active" : generation ? "retired" : "paused",
        generation,
        accepted,
        pending: path?.pending ?? 0,
        bytes: path?.queuedBytes ?? 0,
        cutoff: path?.cutoff ?? 0,
        drainBy,
        handoff,
      };
    },
  };
}
