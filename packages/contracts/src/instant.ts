export const meetingPath = "/api/v1/meetings/";
export const meetingActions = [
  "create",
  "restricted",
  "home",
  "state",
  "join",
  "withdraw",
  "start",
  "invite",
  "revoke",
  "end",
] as const;
export type MeetingAction = (typeof meetingActions)[number];
export const isReference = (x: unknown): x is string =>
  typeof x === "string" && /^[a-zA-Z0-9_-]{32}$/.test(x);
const isCode = (x: unknown): x is string => typeof x === "string" && /^[A-Z2-7]{12}$/.test(x);
export function parseLocator(value: string, origin: string) {
  const prefix = `${origin}/join#`;
  if (value.startsWith(prefix)) {
    const ref = value.slice(prefix.length);
    return isReference(ref) ? ref : null;
  }
  return /^(?:[a-z2-7]{12}|[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4})$/i.test(value)
    ? value.replaceAll("-", "").toUpperCase()
    : null;
}
export function groupCode(code: string) {
  if (!isCode(code)) throw new Error("invalid_code");
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}
const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const fields = (x: Record<string, unknown>, names: string[]) =>
  Object.keys(x).length === names.length && names.every((n) => Object.hasOwn(x, n));
const uuid = (x: unknown) =>
  typeof x === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export type MeetingBody = { key?: string; room?: string; version?: string; locator?: string };
export function meetingInput(op: MeetingAction, x: unknown): x is MeetingBody {
  if (!object(x)) return false;
  switch (op) {
    case "home":
      return fields(x, []);
    case "restricted":
    case "create":
      return fields(x, ["key"]) && uuid(x.key);
    case "join":
      return (
        fields(x, ["key", "locator"]) &&
        uuid(x.key) &&
        (isReference(x.locator) || isCode(x.locator))
      );
    case "state":
      return fields(x, ["room"]) && isReference(x.room);
    case "start":
    case "end":
    case "invite":
    case "withdraw":
    case "revoke":
      return (
        fields(x, ["room", "version"]) &&
        isReference(x.room) &&
        typeof x.version === "string" &&
        /^[1-9][0-9]{0,8}$/.test(x.version)
      );
    default:
      return false;
  }
}
type Binding = { room: string; version: number; until: number };
export type Hosted = Binding & {
  kind: "host";
  phase: "waiting" | "active";
  restricted: boolean;
  sharing: boolean;
  codeUntil: number | null;
};
export type Invitation = { reference: string; code: string };
export type MeetingState =
  Hosted | (Binding & { kind: "pending" }) | { kind: "closed" | "withdrawn" | "idle" };
export type MeetingResult =
  | MeetingState
  | (Hosted & Invitation)
  | {
      error:
        | "invalid_meeting"
        | "expired"
        | "limited"
        | "forbidden"
        | "bad_request"
        | "unavailable";
    };
const positive = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
export function meetingResult(op: MeetingAction, x: unknown): x is MeetingResult {
  if (!object(x)) return false;
  if ("error" in x)
    return (
      fields(x, ["error"]) &&
      typeof x.error === "string" &&
      ["invalid_meeting", "expired", "limited", "forbidden", "bad_request", "unavailable"].includes(
        x.error,
      )
    );
  if (x.kind === "idle" || x.kind === "closed" || x.kind === "withdrawn")
    return fields(x, ["kind"]);
  const base = ["kind", "room", "version", "until"];
  if (!isReference(x.room) || !positive(x.version) || !positive(x.until)) return false;
  if (x.kind === "pending") return fields(x, base);
  const share = op === "invite";
  return (
    x.kind === "host" &&
    fields(x, [
      ...base,
      "phase",
      "restricted",
      "sharing",
      "codeUntil",
      ...(share ? ["reference", "code"] : []),
    ]) &&
    (x.phase === "waiting" || x.phase === "active") &&
    typeof x.restricted === "boolean" &&
    typeof x.sharing === "boolean" &&
    (x.sharing ? positive(x.codeUntil) : x.codeUntil === null) &&
    (!share || (x.sharing && isReference(x.reference) && isCode(x.code)))
  );
}
