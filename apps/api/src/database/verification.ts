import { isVerificationState } from "@together/contracts";
import { DatabaseError } from "./config.ts";
import type { Database } from "./pool.ts";
import { SessionHandle } from "./sessions.ts";

type Step =
  | { op: "status" }
  | { op: "request"; digest: Buffer; expected: Buffer }
  | { op: "sent" | "failed"; digest: Buffer }
  | { op: "confirm"; digest: Buffer; expected: Buffer; salt: Buffer; replacement: Buffer };

export async function emailProof(db: Database, handle: SessionHandle, email: string, step: Step) {
  try {
    return await db.transaction(async (c) => {
      const { rows } = await c.query("SELECT tm.email_proof($1,$2,$3,$4,$5,$6,$7) AS outcome", [
        step.op,
        SessionHandle.parameter(handle),
        email,
        "digest" in step ? step.digest : null,
        "expected" in step ? step.expected : null,
        step.op === "confirm" ? step.salt : null,
        step.op === "confirm" ? step.replacement : null,
      ]);
      const result: unknown = rows[0]?.outcome;
      if (
        result === "expired" ||
        result === "invalid_proof" ||
        result === "limited" ||
        (step.op === "confirm" && result === "confirmed") ||
        (step.op === "request" && result === "dispatch") ||
        isVerificationState(result)
      )
        return result;
      throw new DatabaseError("invalid_email_response");
    });
  } catch (e) {
    if (e instanceof DatabaseError && e.message === "database_TM001") return "expired";
    if (e instanceof DatabaseError && e.message === "database_TM002") return "invalid_proof";
    throw e;
  }
}
