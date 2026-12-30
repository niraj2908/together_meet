import { createHash } from "node:crypto";
import {
  planInput,
  planResult,
  type PlanAction,
  type PlanInput,
  type PlanResult,
} from "@together/contracts";
import { SessionHandle } from "./sessions.ts";
import { DatabaseError } from "./config.ts";
import type { Connection, Database } from "./pool.ts";
import { reference, shortCode } from "./instant.ts";

const digest = (v: string | null) => v && createHash("sha256").update(v).digest();
export async function executePlan(
  c: Connection,
  handle: SessionHandle,
  op: PlanAction,
  input: PlanInput,
): Promise<PlanResult> {
  if (!planInput(op, input)) return { error: "bad_request" };
  const link = op === "publish" || op === "target" ? reference() : null;
  const code = op === "publish" || op === "code" ? shortCode() : null;
  const { rows } = await c.query("SELECT tm.planner($1,$2,$3,$4,$5,$6) AS result", [
    SessionHandle.parameter(handle),
    op,
    input,
    op === "schedule" ? reference() : null,
    digest(link),
    digest(code),
  ]);
  const result = rows[0]?.result;
  if (result?.kind === "issued") {
    if (link) result.reference = link;
    if (code && result.codeUntil !== null) result.code = code;
  }
  if (!planResult(op, result)) throw new DatabaseError("invalid_plan_result");
  return result;
}

export async function plan(
  db: Database,
  handle: SessionHandle,
  op: PlanAction,
  input: PlanInput,
): Promise<PlanResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction((c) => executePlan(c, handle, op, input), true);
    } catch (e) {
      if (e instanceof DatabaseError) {
        if (
          e.message === "database_23505" &&
          attempt < 2 &&
          ["schedule", "publish", "target", "code"].includes(op)
        )
          continue;
        if (e.message === "database_TM001" || e.message === "database_23505")
          return { error: "stale" };
        if (e.message === "database_22023") return { error: "invalid_time" };
      }
      throw e;
    }
  }
}
