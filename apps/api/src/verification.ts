import { createHash, randomBytes } from "node:crypto";
import {
  passwordProblem,
  type VerificationInput,
  type VerificationState,
} from "@together/contracts";
import { derive, listSessions, profile, verify } from "./database/accounts.ts";
import { DatabaseError } from "./database/config.ts";
import type { Database } from "./database/pool.ts";
import type { SessionHandle } from "./database/sessions.ts";
import { emailProof } from "./database/verification.ts";

// Only an isolated test harness supplies this port. No environment switch or HTTP inbox.
export type OfflineDelivery = {
  deliver(
    address: string,
    code: string,
    signal: AbortSignal,
    purpose: "verify-email" | "password-reset",
  ): Promise<void>;
};
const hash = (code: string) =>
  createHash("sha256").update("verify-email:v1:").update(code).digest();

export async function deliver(
  adapter: OfflineDelivery,
  address: string,
  code: string,
  purpose: "verify-email" | "password-reset",
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error());
      }, 5000);
    });
    await Promise.race([timeout, adapter.deliver(address, code, controller.signal, purpose)]);
    return "sent" as const;
  } catch {
    return "failed" as const;
  } finally {
    clearTimeout(timer);
  }
}

export async function verification(
  db: Database,
  handle: SessionHandle,
  input: VerificationInput,
  adapter: OfflineDelivery | undefined,
  allow: (address: string) => boolean,
) {
  // A status read must not keep the session alive.
  const account =
    input.action === "email-status" ? await listSessions(db, handle) : await profile(db, handle);
  if (!account) return "expired";
  const { email, verified } = account;
  if (verified || !adapter || !email.endsWith("@example.invalid")) {
    return {
      state: "verification",
      phase: verified ? "verified" : "unavailable",
      retryMs: 0,
      remainingMs: 0,
    } satisfies VerificationState;
  }
  if (input.action === "email-status") return emailProof(db, handle, email, { op: "status" });
  if (!allow(email)) return "limited";
  const expected = await verify(db, email, input.currentPassword);
  if (!expected) return "invalid_credentials";
  if (input.action === "email-confirm") {
    const problem = passwordProblem(input.newPassword);
    if (problem) return problem;
    if (input.currentPassword.normalize("NFC") === input.newPassword.normalize("NFC"))
      return "password_unchanged";
    const salt = randomBytes(16);
    const replacement = await derive(input.newPassword, salt);
    return emailProof(db, handle, email, {
      op: "confirm",
      expected,
      salt,
      replacement,
      digest: hash(input.code),
    });
  }
  const code = randomBytes(24).toString("base64url");
  const digest = hash(code);
  const result = await emailProof(db, handle, email, { op: "request", digest, expected });
  if (result !== "dispatch") return result;
  // No database client is held during delivery. A failed or unknown handoff cannot confirm.
  const op = await deliver(adapter, email, code, "verify-email");
  const outcome = await emailProof(db, handle, email, { op, digest });
  if (outcome === "dispatch") throw new DatabaseError("invalid_delivery_response");
  return outcome;
}
