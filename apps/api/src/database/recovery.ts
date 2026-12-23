import { DatabaseError } from "./config.ts";
import type { Database } from "./pool.ts";

export type ResetProof = { email: string; selector: Buffer; digest: Buffer };
type Operation =
  { op: "request" | "sent" | "failed" } | { op: "confirm"; salt: Buffer; verifier: Buffer };
export async function recoveryStep(db: Database, proof: ResetProof, step: Operation) {
  try {
    return await db.transaction(async (c) => {
      const { rows } = await c.query("SELECT tm.password_recovery($1,$2,$3,$4,$5,$6) AS ok", [
        step.op,
        proof.email,
        proof.selector,
        proof.digest,
        step.op === "confirm" ? step.salt : null,
        step.op === "confirm" ? step.verifier : null,
      ]);
      const ok: unknown = rows[0]?.ok;
      if (typeof ok !== "boolean") throw new DatabaseError("invalid_recovery_response");
      return ok;
    });
  } catch (error) {
    if (error instanceof DatabaseError && error.message === "database_TM002") return false;
    throw error;
  }
}
