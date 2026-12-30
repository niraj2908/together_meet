import { isReference } from "./instant.ts";
import { fitsPassword } from "./auth.ts";

export const controlPath = "/api/v1/meetings/control/";
export const controls = [
  "guest",
  "restore",
  "sync",
  "watch",
  "admit",
  "all",
  "reject",
  "redeem",
  "connect",
  "disconnect",
  "resume",
  "remove",
  "withdraw",
  "leave",
  "stay",
  "offer",
  "accept",
  "demote",
  "transfer-offer",
  "transfer-accept",
  "transfer-decline",
  "transfer-cancel",
  "group-create",
  "group-rename",
  "group-assign",
  "group-recall",
  "group-distribute",
  "group-enter",
  "group-return",
  "group-close",
  "group-close-all",
  "lock",
  "unlock",
] as const;
export type Control = (typeof controls)[number];
const roles = ["host", "anonymousHost", "coHost", "participant", "guest"] as const;
const phases = ["waiting", "approved", "admitted", "connected", "reconnecting"] as const;
export type Role = (typeof roles)[number];
export type Group = { id: string; name: string };
export type Person = {
  group?: string;
  inside?: boolean;
  id: string;
  revision: number;
  role: Role;
  name: string | null;
  state: (typeof phases)[number];
  eligible: boolean;
};
export type Snapshot = {
  kind: "snapshot";
  room: string;
  version: number;
  revision: number;
  self: string;
  role: Role;
  status: Person["state"] | "owner";
  now: number;
  deadline: number;
  until: number;
  offer: boolean;
  continuity?: { renewBy: number | null; proofUntil: number | null };
  transfer?: { id: string; peer: string; until: number };
  groups?: Group[];
  placement?: Group & { inside: boolean };
  locked: boolean;
  present: boolean;
  people: Person[];
  count: number;
  codeUntil: number | null;
  audience?: "general" | "target";
  outcome: string;
};
const endings = ["left", "withdrawn", "rejected", "removed", "ended", "expired"] as const;
const failures = [
  "invalid_meeting",
  "forbidden",
  "expired",
  "limited",
  "stale",
  "locked",
  "denied",
  "capacity_full",
  "bad_request",
  "unavailable",
] as const;
export type Terminal = { kind: "terminal"; reason: (typeof endings)[number] };
export type ControlResult =
  | Snapshot
  | Terminal
  | { kind: "idle" }
  | { kind: "lobby"; room: string }
  | { error: (typeof failures)[number] };
export type ControlBody = {
  room?: string;
  version?: string;
  revision?: string;
  target?: string;
  transfer?: string;
  group?: string;
  expected?: string;
  key?: string;
  locator?: string;
  name?: string;
  tag?: string;
  scope?: "guest" | "host";
};
export function guestName(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 144 ||
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
  )
    return null;
  const label = value
    .normalize("NFC")
    .trim()
    .replace(/\p{Zs}+/gu, " ");
  return /[\p{L}\p{N}\p{So}]/u.test(label) && Array.from(label).length <= 48 ? label : null;
}
export function groupName(value: unknown) {
  const label = guestName(value);
  return label && Array.from(label).length <= 32 ? label : null;
}
const uuid = (x: unknown) =>
  typeof x === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const version = (x: unknown) => typeof x === "string" && /^[1-9]\d{0,8}$/.test(x);
export type MeetingRenewal = {
  room: string;
  self: string;
  version: string;
  revision: string;
  currentPassword?: string;
};
export function meetingRenewal(x: unknown): x is MeetingRenewal {
  if (
    !record(x) ||
    !isReference(x.room) ||
    !uuid(x.self) ||
    !version(x.version) ||
    !version(x.revision)
  )
    return false;
  const keys = ["room", "self", "version", "revision"];
  if (exact(x, ...keys)) return true;
  return (
    exact(x, ...keys, "currentPassword") &&
    typeof x.currentPassword === "string" &&
    !!x.currentPassword &&
    fitsPassword(x.currentPassword) &&
    fitsPassword(x.currentPassword.normalize("NFC"))
  );
}
const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const exact = (x: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
function oneOf<T extends string>(x: unknown, set: readonly T[]): x is T {
  return typeof x === "string" && set.some((y) => y === x);
}
export function controlInput(op: Control, x: unknown): x is ControlBody {
  if (!record(x) || !oneOf(op, controls)) return false;
  if (op === "guest")
    return (
      exact(x, "key", "locator", "name") &&
      uuid(x.key) &&
      guestName(x.name) !== null &&
      (isReference(x.locator) ||
        (typeof x.locator === "string" && /^[A-Z2-7]{12}$/.test(x.locator)))
    );
  if (op === "restore")
    return exact(x) || (exact(x, "scope") && (x.scope === "guest" || x.scope === "host"));
  if (!isReference(x.room)) return false;
  if (op === "sync") return exact(x, "room");
  if (op === "watch")
    return exact(x, "room", "tag") && typeof x.tag === "string" && /^[a-f0-9]{64}$/.test(x.tag);
  if (!uuid(x.key) || !version(x.version) || !version(x.revision)) return false;
  const base = ["room", "key", "version", "revision"];
  if (op === "group-create") return exact(x, ...base, "name") && groupName(x.name) !== null;
  if (op === "group-rename")
    return exact(x, ...base, "group", "name") && uuid(x.group) && groupName(x.name) !== null;
  if (op === "group-assign")
    return (
      exact(x, ...base, "group", "target", "expected") &&
      uuid(x.group) &&
      uuid(x.target) &&
      version(x.expected)
    );
  if (op === "group-recall")
    return exact(x, ...base, "target", "expected") && uuid(x.target) && version(x.expected);
  if (op === "group-enter" || op === "group-return" || op === "group-close")
    return exact(x, ...base, "group") && uuid(x.group);
  if (op === "transfer-accept" || op === "transfer-decline" || op === "transfer-cancel")
    return exact(x, ...base, "transfer") && uuid(x.transfer);
  return ["admit", "reject", "remove", "offer", "demote", "transfer-offer"].includes(op)
    ? exact(x, ...base, "target", "expected") && uuid(x.target) && version(x.expected)
    : exact(x, ...base);
}
const positive = (x: unknown): x is number => Number.isSafeInteger(x) && Number(x) > 0;
function person(x: unknown): x is Person {
  return (
    record(x) &&
    exact(
      x,
      "id",
      "revision",
      "name",
      "role",
      "state",
      "eligible",
      ...(Object.hasOwn(x, "group") ? ["group", "inside"] : []),
    ) &&
    (!Object.hasOwn(x, "group") ||
      (uuid(x.group) &&
        typeof x.inside === "boolean" &&
        !x.eligible &&
        (x.role === "guest" || x.role === "participant") &&
        (x.state === "connected" || x.state === "reconnecting"))) &&
    uuid(x.id) &&
    positive(x.revision) &&
    oneOf(x.role, roles) &&
    oneOf(x.state, phases) &&
    typeof x.eligible === "boolean" &&
    (x.role === "guest"
      ? typeof x.name === "string" && guestName(x.name) === x.name
      : x.name === null)
  );
}
export function controlResult(x: unknown): x is ControlResult {
  if (!record(x)) return false;
  if ("error" in x) return exact(x, "error") && oneOf(x.error, failures);
  if (x.kind === "idle") return exact(x, "kind");
  if (x.kind === "terminal") return exact(x, "kind", "reason") && oneOf(x.reason, endings);
  if (x.kind === "lobby") return exact(x, "kind", "room") && isReference(x.room);
  if (
    x.kind !== "snapshot" ||
    !exact(
      x,
      "kind",
      "room",
      "version",
      "revision",
      "self",
      "role",
      "status",
      "now",
      "deadline",
      "until",
      "offer",
      ...(Object.hasOwn(x, "continuity") ? ["continuity"] : []),
      ...(Object.hasOwn(x, "transfer") ? ["transfer"] : []),
      ...(Object.hasOwn(x, "groups") ? ["groups"] : []),
      ...(Object.hasOwn(x, "placement") ? ["placement"] : []),
      "locked",
      "present",
      "people",
      "count",
      "codeUntil",
      ...(Object.hasOwn(x, "audience") ? ["audience"] : []),
      "outcome",
    ) ||
    !isReference(x.room) ||
    !uuid(x.self) ||
    !positive(x.revision) ||
    !positive(x.version) ||
    !oneOf(x.role, roles) ||
    !(x.status === "owner" || oneOf(x.status, phases)) ||
    !positive(x.now) ||
    !positive(x.deadline) ||
    !positive(x.until) ||
    x.until > x.deadline ||
    typeof x.present !== "boolean" ||
    typeof x.locked !== "boolean" ||
    typeof x.offer !== "boolean" ||
    !(x.codeUntil === null || positive(x.codeUntil)) ||
    typeof x.outcome !== "string" ||
    !/^(ok|bulk:\d{1,3}:\d{1,3})$/.test(x.outcome) ||
    !Array.isArray(x.people) ||
    x.people.length > 200 ||
    !x.people.every(person) ||
    new Set(x.people.map((p) => p.id)).size !== x.people.length
  )
    return false;
  if (
    Object.hasOwn(x, "audience") &&
    ((x.role !== "host" && x.role !== "anonymousHost") ||
      (x.audience !== "general" &&
        !(x.audience === "target" && x.role === "host" && x.codeUntil === null)))
  )
    return false;
  const active = x.people.filter((p) => p.state === "connected" || p.state === "reconnecting");
  if (Object.hasOwn(x, "continuity")) {
    const value = x.continuity;
    if (
      x.status !== "connected" ||
      x.role === "guest" ||
      !record(value) ||
      !exact(value, "renewBy", "proofUntil") ||
      (value.renewBy !== null && (!positive(value.renewBy) || value.renewBy >= x.deadline)) ||
      (value.proofUntil !== null &&
        (x.role === "anonymousHost" ||
          !positive(value.proofUntil) ||
          value.proofUntil > x.now + 300000))
    )
      return false;
  }
  const ids = new Set<string>();
  if (Object.hasOwn(x, "groups")) {
    if (
      x.role !== "host" ||
      x.status !== "connected" ||
      !Array.isArray(x.groups) ||
      x.groups.length > 20
    )
      return false;
    for (const g of x.groups) {
      if (
        !record(g) ||
        !exact(g, "id", "name") ||
        typeof g.id !== "string" ||
        !uuid(g.id) ||
        typeof g.name !== "string" ||
        groupName(g.name) !== g.name ||
        ids.has(g.id)
      )
        return false;
      ids.add(g.id);
    }
  }
  if (x.people.some((p) => p.group && !ids.has(p.group))) return false;
  if (Object.hasOwn(x, "placement")) {
    const g = x.placement;
    if (
      x.status !== "connected" ||
      (x.role !== "participant" && x.role !== "guest") ||
      !record(g) ||
      !exact(g, "id", "name", "inside") ||
      !uuid(g.id) ||
      typeof g.name !== "string" ||
      groupName(g.name) !== g.name ||
      typeof g.inside !== "boolean" ||
      x.offer ||
      !active.some((p) => p.id === x.self) ||
      active.some(
        (p) => (p.role !== "participant" && p.role !== "guest") || (!g.inside && p.id !== x.self),
      )
    )
      return false;
  }
  if (Object.hasOwn(x, "transfer")) {
    const t = x.transfer;
    if (
      !record(t) ||
      !exact(t, "id", "peer", "until") ||
      !uuid(t.id) ||
      !uuid(t.peer) ||
      !positive(t.until) ||
      t.until <= x.now ||
      t.until > Math.min(x.until, x.now + 60000) ||
      x.status !== "connected" ||
      !x.present ||
      x.locked ||
      !(x.role === "host" || x.role === "coHost") ||
      !active.some((p) => p.id === x.self && p.role === x.role && p.state === "connected") ||
      !active.some(
        (p) =>
          p.id === t.peer &&
          p.role === (x.role === "host" ? "coHost" : "host") &&
          p.state === "connected",
      )
    )
      return false;
  }
  if (x.status !== "connected" && (x.people.length || x.count !== 0 || x.present || x.locked))
    return false;
  if (x.offer && (x.role !== "participant" || !x.present)) return false;
  if (x.codeUntil !== null && x.role !== "host" && x.role !== "anonymousHost") return false;
  if ((x.role === "guest" || x.role === "participant") && active.length !== x.people.length)
    return false;
  return x.count === active.length && active.length <= 100;
}

export type ControlEvent =
  | Exclude<ControlResult, Snapshot>
  | { kind: "update"; tag: string; data: Snapshot }
  | { kind: "unchanged"; tag: string; now: number };
export function controlEvent(x: unknown): x is ControlEvent {
  if (!record(x)) return false;
  if (x.kind === "update" || x.kind === "unchanged") {
    if (typeof x.tag !== "string" || !/^[a-f0-9]{64}$/.test(x.tag)) return false;
    if (x.kind === "unchanged") return exact(x, "kind", "tag", "now") && positive(x.now);
    return (
      exact(x, "kind", "tag", "data") &&
      controlResult(x.data) &&
      "kind" in x.data &&
      x.data.kind === "snapshot"
    );
  }
  return controlResult(x) && !("kind" in x && x.kind === "snapshot");
}
