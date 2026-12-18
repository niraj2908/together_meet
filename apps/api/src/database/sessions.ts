import { randomBytes } from "node:crypto";
import { DatabaseError } from "./config.ts";
import type { Connection, Database } from "./pool.ts";

export function isUuid(x: unknown): x is string {
  return typeof x === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
}

// Opaque server-only value. Ordinary logging and JSON serialization expose no bytes.
export class SessionHandle {
  readonly #bytes: Buffer;
  private constructor(bytes: Buffer) {
    this.#bytes = bytes;
  }

  static create() {
    return new SessionHandle(randomBytes(32));
  }

  static parse(value: unknown) {
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(value)) return null;
    const bytes = Buffer.from(value, "base64url");
    return bytes.toString("base64url") === value ? new SessionHandle(bytes) : null;
  }

  static parameter(handle: SessionHandle) {
    if (!(handle instanceof SessionHandle) || !(#bytes in handle))
      throw new DatabaseError("invalid_session_handle");
    return Buffer.from(handle.#bytes);
  }
}

function decode(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 5 ||
    !("account" in value && isUuid(value.account)) ||
    !("device" in value && isUuid(value.device)) ||
    !("fresh" in value && typeof value.fresh === "boolean") ||
    !(
      "expires" in value &&
      typeof value.expires === "number" &&
      Number.isSafeInteger(value.expires)
    ) ||
    !(
      "absolute" in value &&
      typeof value.absolute === "number" &&
      Number.isSafeInteger(value.absolute)
    ) ||
    value.expires <= 0 ||
    value.expires > value.absolute ||
    value.absolute > 8640000000000000
  )
    throw new DatabaseError("invalid_session_result");
  return {
    account: value.account,
    device: value.device,
    expires: value.expires,
    absolute: value.absolute,
    fresh: value.fresh,
  };
}

// Direct UUID issuance is restricted to synthetic operator fixtures.
export async function issueSession(c: Connection, account: string) {
  if (!isUuid(account)) throw new DatabaseError("invalid_principal");
  const handle = SessionHandle.create();
  const result = await c.query("SELECT tm.issue_session($1,$2) AS info", [
    account,
    SessionHandle.parameter(handle),
  ]);
  return { handle, info: decode(result.rows[0]?.info) };
}

// The password issuer must recheck the same verifier under the account lock.
export async function issuePasswordSession(c: Connection, email: string, expected: Buffer) {
  const handle = SessionHandle.create();
  const { rows } = await c.query("SELECT tm.password_session($1,$2,$3) AS info", [
    email,
    expected,
    SessionHandle.parameter(handle),
  ]);
  return rows[0]?.info === null ? null : { handle, info: decode(rows[0]?.info) };
}

type Action =
  | { op: "lookup" | "logout" | "revoke_all" }
  | { op: "renew"; replacement: SessionHandle }
  | { op: "revoke_device"; device: string };

async function action(c: Connection, handle: SessionHandle, command: Action): Promise<unknown> {
  const result = await c.query("SELECT tm.session_action($1,$2,$3,$4) AS result", [
    command.op,
    SessionHandle.parameter(handle),
    command.op === "renew" ? SessionHandle.parameter(command.replacement) : null,
    command.op === "revoke_device" ? command.device : null,
  ]);
  if (result.rows.length !== 1 || result.rows[0].result === undefined)
    throw new DatabaseError("invalid_session_result");
  return result.rows[0].result;
}

export async function renewOn(c: Connection, handle: SessionHandle) {
  const replacement = SessionHandle.create();
  const result = await action(c, handle, { op: "renew", replacement });
  return result === null ? null : { handle: replacement, info: decode(result) };
}

export async function invalidateOn(
  c: Connection,
  handle: SessionHandle,
  device: "logout" | "revoke_all" | { id: string },
) {
  const command: Action =
    typeof device === "string" ? { op: device } : { op: "revoke_device", device: device.id };
  if (command.op === "revoke_device" && !isUuid(command.device))
    throw new DatabaseError("invalid_device");
  const result = await action(c, handle, command);
  if (result !== null && result !== true) throw new DatabaseError("invalid_session_result");
  return result === true;
}

// Only return a new credential after the pool confirms COMMIT. A lost response
// requires fresh authentication. Never retry an unknown rotation automatically.
export function sessions(db: Database) {
  return {
    lookup: (handle: SessionHandle) =>
      db.transaction(async (c) => {
        const result = await action(c, handle, { op: "lookup" });
        return result === null ? null : decode(result);
      }),
    renew: (handle: SessionHandle) => db.transaction((c) => renewOn(c, handle)),
    logout: (handle: SessionHandle) => db.transaction((c) => invalidateOn(c, handle, "logout")),
    revokeDevice: (handle: SessionHandle, id: string) =>
      db.transaction((c) => invalidateOn(c, handle, { id })),
    revokeAll: (handle: SessionHandle) =>
      db.transaction((c) => invalidateOn(c, handle, "revoke_all")),
  };
}
