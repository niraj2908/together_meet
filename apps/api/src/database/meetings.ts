import { DatabaseError } from "./config.ts";
import type { Connection, Database } from "./pool.ts";

// Private authentication references resolved by the server, never wire payloads.
type Context = {
  room: string;
  device: string;
  epoch: number;
  subject: string;
  revision: number;
};
export type Command = Context &
  (
    | { action: "reserve"; reference: string; request: string }
    | { action: "redeem" | "connect" | "revoke_invite"; reference: string }
    | { action: "disconnect" | "resume" | "companion" | "remove" | "revoke" | "lock" | "sweep" }
  );

type Decision =
  | { code: "reserved"; ticket: string; until: number }
  | {
      code:
        | "ok"
        | "denied"
        | "stale"
        | "key_conflict"
        | "closed"
        | "locked"
        | "clock_error"
        | "ineligible"
        | "host_absent"
        | "capacity_full";
    };

function uuid(x: unknown): x is string {
  return typeof x === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
}

function revision(n: number) {
  return Number.isInteger(n) && n > 0 && n <= 2147483647;
}

function validate(input: Command) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new DatabaseError("invalid_command");
  const keys = ["room", "device", "subject", "epoch", "revision", "action"];
  switch (input.action) {
    case "reserve":
      if (!uuid(input.request)) throw new DatabaseError("invalid_command");
      keys.push("request", "reference");
      if (!uuid(input.reference)) throw new DatabaseError("invalid_command");
      break;
    case "redeem":
    case "connect":
    case "revoke_invite":
      if (!uuid(input.reference)) throw new DatabaseError("invalid_command");
      keys.push("reference");
      break;
    case "disconnect":
    case "resume":
    case "companion":
    case "remove":
    case "revoke":
    case "lock":
    case "sweep":
      break;
    default:
      throw new DatabaseError("invalid_command");
  }
  if (
    !uuid(input.room) ||
    !uuid(input.device) ||
    !uuid(input.subject) ||
    !revision(input.epoch) ||
    !revision(input.revision) ||
    Object.keys(input).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(input, k))
  )
    throw new DatabaseError("invalid_command");
}

function decode(value: unknown): Decision {
  if (value && typeof value === "object" && "code" in value) {
    switch (value.code) {
      case "reserved":
        if (
          Object.keys(value).length === 3 &&
          "ticket" in value &&
          uuid(value.ticket) &&
          "until" in value &&
          typeof value.until === "number" &&
          Number.isSafeInteger(value.until) &&
          value.until > 0 &&
          value.until <= 8640000000000000
        )
          return { code: value.code, ticket: value.ticket, until: value.until };
        break;
      case "ok":
      case "denied":
      case "stale":
      case "key_conflict":
      case "closed":
      case "locked":
      case "clock_error":
      case "ineligible":
      case "host_absent":
      case "capacity_full":
        if (Object.keys(value).length === 1) return { code: value.code };
    }
  }
  throw new DatabaseError("invalid_decision");
}

export async function execute(c: Connection, input: Command) {
  validate(input);
  const { rows } = await c.query("SELECT tm.command($1,$2,$3,$4,$5,$6,$7,$8) AS decision", [
    input.room,
    input.device,
    input.epoch,
    input.action,
    input.subject,
    input.revision,
    Object.hasOwn(input, "reference") && "reference" in input ? input.reference : null,
    Object.hasOwn(input, "request") && "request" in input ? input.request : null,
  ]);
  if (rows.length !== 1) throw new DatabaseError("invalid_decision");
  return decode(rows[0].decision);
}

export function meetingCommand(db: Database, input: Command) {
  // Snapshot scalar fields before the first await, including across retries.
  const command = { ...input };
  validate(command);
  return db.transaction((c) => execute(c, command), true);
}
