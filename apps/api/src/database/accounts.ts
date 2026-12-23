import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import {
  canonicalEmail,
  isSessionList,
  passwordProblem,
  type SecurityInput,
} from "@together/contracts";
import { DatabaseError } from "./config.ts";
import type { Database } from "./pool.ts";
import { issuePasswordSession, SessionHandle } from "./sessions.ts";

// Profile 1 is fixed. Never let a stored row or a request choose resource costs.
let active = 0;
export async function derive(password: string, salt: Buffer) {
  if (active >= 2) throw new DatabaseError("hash_busy");
  active++;
  const message = Buffer.from(password.normalize("NFC"));
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      argon2(
        "argon2id",
        { message, nonce: salt, parallelism: 1, memory: 32768, passes: 3, tagLength: 32 },
        (error, key) => (error ? reject(new DatabaseError("hash_failed")) : resolve(key)),
      );
    });
  } finally {
    message.fill(0);
    active--;
  }
}

export async function register(db: Database, email: string, password: string) {
  const salt = randomBytes(16);
  const verifier = await derive(password, salt);
  await db.transaction(async (c) => {
    await c.query("SELECT tm.enroll($1,$2,$3)", [email, salt, verifier]);
  });
}

export async function verify(db: Database, email: string, password: string) {
  const credential = await db.transaction(async (c) => {
    const { rows } = await c.query("SELECT profile,salt,verifier FROM tm.password_for($1)", [
      email,
    ]);
    if (!rows.length) return null;
    const row = rows[0];
    if (
      rows.length !== 1 ||
      row.profile !== 1 ||
      !Buffer.isBuffer(row.salt) ||
      row.salt.length !== 16 ||
      !Buffer.isBuffer(row.verifier) ||
      row.verifier.length !== 32
    )
      throw new DatabaseError("invalid_credential_row");
    return { salt: row.salt, verifier: row.verifier };
  });
  const candidate = await derive(password, credential?.salt ?? randomBytes(16));
  if (!timingSafeEqual(candidate, credential?.verifier ?? randomBytes(32)) || !credential)
    return null;
  return candidate;
}
export async function login(db: Database, email: string, password: string) {
  const candidate = await verify(db, email, password);
  if (!candidate) return null;
  try {
    return await db.transaction((c) => issuePasswordSession(c, email, candidate));
  } catch (error) {
    if (error instanceof DatabaseError && error.message === "database_TM001") return null;
    throw error;
  }
}

export function listSessions(db: Database, handle: SessionHandle) {
  return db.transaction(async (c) => {
    const { rows } = await c.query("SELECT tm.security_list($1) AS list", [
      SessionHandle.parameter(handle),
    ]);
    const list: unknown = rows[0]?.list;
    if (list === null || isSessionList(list)) return list;
    throw new DatabaseError("invalid_session_list");
  });
}

export async function secureAccount(
  db: Database,
  handle: SessionHandle,
  input: SecurityInput,
  allow: (email: string) => boolean,
) {
  const identity = await profile(db, handle);
  if (!identity) return "expired";
  if (!allow(identity.email)) return "limited";
  const expected = await verify(db, identity.email, input.currentPassword);
  if (!expected) return "invalid_credentials";
  let salt: Buffer | null = null;
  let next: Buffer | null = null;
  if (input.action === "change-password") {
    const problem = passwordProblem(input.newPassword);
    if (problem) return problem;
    if (input.currentPassword.normalize("NFC") === input.newPassword.normalize("NFC"))
      return "password_unchanged";
    salt = randomBytes(16);
    next = await derive(input.newPassword, salt);
  }
  try {
    return await db.transaction(async (c) => {
      if (input.action === "delete-account") {
        const { rows } = await c.query("SELECT tm.delete_account($1,$2) AS removed", [
          SessionHandle.parameter(handle),
          expected,
        ]);
        if (typeof rows[0]?.removed !== "boolean")
          throw new DatabaseError("invalid_deletion_result");
        return rows[0].removed ? ("updated" as const) : ("expired" as const);
      }
      const { rows } = await c.query("SELECT tm.secure_action($1,$2,$3,$4,$5,$6) AS outcome", [
        SessionHandle.parameter(handle),
        input.action,
        input.action === "revoke" ? input.reference : null,
        expected,
        salt,
        next,
      ]);
      const value: unknown = rows[0]?.outcome;
      if (value === "updated" || value === "expired") return value;
      if (value === "denied") return "missing_session" as const;
      throw new DatabaseError("invalid_security_response");
    });
  } catch (error) {
    if (error instanceof DatabaseError && error.message === "database_TM001") return "expired";
    throw error;
  }
}

export function profile(db: Database, handle: SessionHandle) {
  return db.transaction(async (c) => {
    const { rows } = await c.query("SELECT tm.current_email($1) AS identity", [
      SessionHandle.parameter(handle),
    ]);
    const identity = rows[0]?.identity;
    if (identity === null) return null;
    if (
      !identity ||
      typeof identity.email !== "string" ||
      canonicalEmail(identity.email) !== identity.email ||
      typeof identity.verified !== "boolean"
    )
      throw new DatabaseError("invalid_profile");
    return { email: identity.email as string, verified: identity.verified as boolean };
  });
}
