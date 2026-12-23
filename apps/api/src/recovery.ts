import { createHash, randomBytes } from "node:crypto";
import { passwordProblem } from "@together/contracts";
import { derive } from "./database/accounts.ts";
import type { Database } from "./database/pool.ts";
import { recoveryStep } from "./database/recovery.ts";
import { deliver, type OfflineDelivery } from "./verification.ts";

export function recoveryProof(email: string, code: string) {
  return {
    email,
    selector: createHash("sha256").update("reset-selector:v1:").update(code.slice(0, 32)).digest(),
    digest: createHash("sha256").update("reset-password:v1:").update(code).digest(),
  };
}
export async function requestRecovery(db: Database, email: string, adapter: OfflineDelivery) {
  const code = randomBytes(48).toString("base64url");
  const proof = recoveryProof(email, code);
  if (!(await recoveryStep(db, proof, { op: "request" }))) return;
  const op = await deliver(adapter, email, code, "password-reset");
  await recoveryStep(db, proof, { op });
}

// The signed-out response never waits for an identity lookup or delivery.
// Even saturation returns the same receipt. There is no persistent mail queue.
export class RecoveryDispatch {
  private readonly jobs = new Set<Promise<void>>();
  private closed = false;
  submit(db: Database, email: string, adapter: OfflineDelivery) {
    if (this.closed || this.jobs.size >= 4) return;
    const job = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => requestRecovery(db, email, adapter))
      .catch(() => {
        /* Fail closed. Never log the destination, proof or provider exception. */
      })
      .finally(() => this.jobs.delete(job));
    this.jobs.add(job);
  }
  async stop() {
    this.closed = true;
    await Promise.all(this.jobs);
  }
}

export async function resetPassword(
  db: Database,
  email: string,
  code: string,
  newPassword: string,
) {
  const problem = passwordProblem(newPassword);
  if (problem) return problem;
  // Equal hash work for every syntactically valid attempt, including unknown addresses.
  const salt = randomBytes(16);
  const verifier = await derive(newPassword, salt);
  const ok = await recoveryStep(db, recoveryProof(email, code), { op: "confirm", salt, verifier });
  return ok ? ("updated" as const) : ("invalid_proof" as const);
}
