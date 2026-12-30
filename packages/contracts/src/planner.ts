import { canonicalEmail } from "./auth.ts";
import { isReference } from "./instant.ts";

export const plannerPath = "/api/v1/meetings/plan/";
export const planActions = [
  "list",
  "inspect",
  "schedule",
  "reschedule",
  "cancel",
  "launch",
  "save",
  "edit",
  "delete",
  "publish",
  "target",
  "unpublish",
  "code",
] as const;
export type PlanAction = (typeof planActions)[number];
export type PlanInput = Partial<
  Record<
    "id" | "key" | "version" | "title" | "zone" | "at" | "local" | "time" | "recipient" | "page",
    string
  >
>;
export type Plan = {
  id: string;
  version: number;
  title: string;
  zone: string;
  at: number;
  phase: "scheduled" | "lobby" | "ready";
  scope: "none" | "target" | "general";
};
export type Template = Pick<Plan, "id" | "version" | "title" | "zone"> & { time: string };
export type Agenda = { kind: "agenda"; now: number; items: Plan[]; templates: Template[] };
export type Issued = {
  kind: "issued";
  version: number;
  expires: number;
  codeUntil: number | null;
  reference?: string;
  code?: string;
};
const failures = [
  "expired",
  "forbidden",
  "unavailable",
  "limited",
  "stale",
  "replayed",
  "occupied",
  "unavailable_item",
  "bad_request",
  "invalid_time",
] as const;
export type PlanResult =
  | Agenda
  | Issued
  | { kind: "detail"; item: Plan; now: number }
  | { kind: "updated" }
  | { kind: "started"; room: string }
  | { error: (typeof failures)[number] };

const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const exact = (x: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
const uuid = (v: unknown) =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const time = (v: unknown) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const title = (v: unknown) =>
  typeof v === "string" &&
  v.trim() === v &&
  v.isWellFormed() &&
  Array.from(v).length <= 80 &&
  /[\p{L}\p{N}\p{S}]/u.test(v) &&
  !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(v);
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 8640000000000000;
export function validZone(zone: unknown): zone is string {
  if (
    typeof zone !== "string" ||
    zone.length > 64 ||
    !/^(UTC|[A-Za-z_+-]+\/[A-Za-z0-9_+/-]+)$/.test(zone)
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
export function localMinute(at: number, zone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const value = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}`;
}
// Probe both sides of modern civil-time transitions, including non-hour changes.
// Round-trip each instant so a nonexistent minute is never silently normalized.
export function instants(local: string, zone: string) {
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(local) || !time(local.slice(11)) || !validZone(zone))
    return [];
  const naive = Date.parse(`${local}Z`);
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 16) !== local) return [];
  const candidates = new Set<number>();
  for (const delta of [-129600000, 0, 129600000]) {
    const sample = naive + delta;
    const at = naive + sample - Date.parse(`${localMinute(sample, zone)}Z`);
    if (localMinute(at, zone) === local) candidates.add(at);
  }
  return [...candidates].sort((a, b) => a - b);
}
export function planInput(op: PlanAction, x: unknown): x is PlanInput {
  if (!record(x)) return false;
  if (op === "list")
    return exact(x, "page") && typeof x.page === "string" && /^[0-4]$/.test(x.page);
  if (op === "inspect") return exact(x, "id") && isReference(x.id);
  if (!uuid(x.key)) return false;
  const keys = ["key"];
  if (op !== "save" && op !== "schedule") {
    keys.push("id", "version");
    if (
      !(op === "edit" || op === "delete" ? uuid(x.id) : isReference(x.id)) ||
      typeof x.version !== "string" ||
      !/^[1-9]\d{0,8}$/.test(x.version)
    )
      return false;
  }
  switch (op) {
    case "schedule":
    case "reschedule":
      return (
        exact(x, ...keys, "title", "zone", "local", "at") &&
        title(x.title) &&
        typeof x.local === "string" &&
        typeof x.zone === "string" &&
        typeof x.at === "string" &&
        /^\d{13}$/.test(x.at) &&
        instants(x.local, x.zone).includes(Number(x.at))
      );
    case "edit":
    case "save":
      return (
        exact(x, ...keys, "title", "zone", "time") &&
        title(x.title) &&
        validZone(x.zone) &&
        time(x.time)
      );
    case "target":
      return (
        exact(x, ...keys, "recipient") &&
        typeof x.recipient === "string" &&
        canonicalEmail(x.recipient) === x.recipient
      );
    case "cancel":
    case "launch":
    case "delete":
    case "publish":
    case "code":
    case "unpublish":
      return exact(x, ...keys);
    default:
      return false;
  }
}
function plan(x: unknown) {
  return (
    record(x) &&
    exact(x, "id", "version", "title", "zone", "at", "phase", "scope") &&
    isReference(x.id) &&
    positive(x.version) &&
    title(x.title) &&
    validZone(x.zone) &&
    positive(x.at) &&
    x.at % 60000 === 0 &&
    ["scheduled", "lobby", "ready"].some((a) => a === x.phase) &&
    ["none", "target", "general"].some((a) => a === x.scope)
  );
}
export function planResult(op: PlanAction, x: unknown): x is PlanResult {
  if (!record(x)) return false;
  if ("error" in x) return exact(x, "error") && failures.some((e) => e === x.error);
  if (op === "list")
    return (
      x.kind === "agenda" &&
      exact(x, "kind", "now", "items", "templates") &&
      positive(x.now) &&
      Array.isArray(x.items) &&
      x.items.length <= 10 &&
      x.items.every(plan) &&
      Array.isArray(x.templates) &&
      x.templates.length <= 16 &&
      x.templates.every(
        (b: unknown) =>
          record(b) &&
          exact(b, "id", "version", "title", "zone", "time") &&
          uuid(b.id) &&
          title(b.title) &&
          time(b.time) &&
          validZone(b.zone) &&
          positive(b.version),
      )
    );
  if (op === "inspect")
    return (
      exact(x, "kind", "item", "now") && x.kind === "detail" && plan(x.item) && positive(x.now)
    );
  if (op === "launch")
    return exact(x, "kind", "room") && x.kind === "started" && isReference(x.room);
  if (op === "publish" || op === "target" || op === "code") {
    const alias = x.codeUntil !== null;
    return (
      x.kind === "issued" &&
      exact(
        x,
        "kind",
        "version",
        "codeUntil",
        "expires",
        ...(op === "code" ? [] : ["reference"]),
        ...(alias ? ["code"] : []),
      ) &&
      positive(x.version) &&
      positive(x.expires) &&
      (op === "code" || isReference(x.reference)) &&
      (alias
        ? op !== "target" &&
          positive(x.codeUntil) &&
          x.codeUntil <= x.expires &&
          typeof x.code === "string" &&
          /^[A-Z2-7]{12}$/.test(x.code)
        : op !== "code")
    );
  }
  return exact(x, "kind") && x.kind === "updated";
}
