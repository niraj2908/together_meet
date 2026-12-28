import { createHash } from "node:crypto";
import {
  controlInput,
  controlResult,
  guestName,
  groupName,
  type Control,
  type ControlBody,
  type ControlResult,
} from "@together/contracts";
import { DatabaseError } from "./config.ts";
import type { Authority } from "./instant.ts";
import type { Connection, Database } from "./pool.ts";
import { SessionHandle } from "./sessions.ts";

export type Caller = Authority & { guest: SessionHandle | null };
function bytes(value: SessionHandle | null) {
  return value && SessionHandle.parameter(value);
}
export async function executeControl(
  c: Connection,
  auth: Caller,
  op: Control,
  input: ControlBody,
): Promise<{ result: ControlResult; issued?: SessionHandle }> {
  if (!controlInput(op, input)) return { result: { error: "bad_request" } };
  if (op === "guest" && (!auth.pre || auth.account)) return { result: { error: "denied" } };
  const grant = op === "guest" ? SessionHandle.create() : null;
  const query = grant
    ? await c.query("SELECT tm.guest_request($1,$2,$3,$4,$5,$6) AS result", [
        bytes(auth.pre),
        bytes(auth.guest),
        bytes(grant),
        createHash("sha256")
          .update(input.locator ?? "")
          .digest(),
        input.key,
        guestName(input.name),
      ])
    : await c.query("SELECT tm.control($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) AS result", [
        op === "watch" ? "sync" : op,
        bytes(auth.account),
        bytes(auth.pre),
        input.scope === "guest" ? null : bytes(auth.host),
        input.scope === "host" ? null : bytes(auth.guest),
        input.room ?? null,
        input.version ?? null,
        input.revision ?? null,
        input.target ?? input.transfer ?? null,
        input.expected ?? null,
        input.key ?? null,
        input.group ?? null,
        groupName(input.name),
      ]);
  const result = query.rows[0]?.result;
  const fresh = result?.kind === "lobby" && result.issued === true;
  if (result?.kind === "lobby") delete result.issued;
  if (!controlResult(result)) throw new DatabaseError("invalid_control_result");
  return fresh && grant ? { result, issued: grant } : { result };
}
export async function control(
  db: Database,
  auth: Caller,
  op: Control,
  input: ControlBody,
): Promise<{ result: ControlResult; issued?: SessionHandle }> {
  try {
    return await db.transaction((c) => executeControl(c, auth, op, input), true);
  } catch (error) {
    if (error instanceof DatabaseError && error.message === "database_TM001")
      return { result: { error: "stale" } as const };
    throw error;
  }
}
