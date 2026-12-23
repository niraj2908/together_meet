import { randomBytes, createHash } from "node:crypto";
import { passkeyList, passkeyOptions, type PasskeyOptions } from "@together/contracts";
import { DatabaseError } from "./config.ts";
import type { Database } from "./pool.ts";
import { SessionHandle } from "./sessions.ts";

type Kind = "login" | "enroll";
const raw = SessionHandle.parameter;
const digest = (challenge: string) => createHash("sha256").update(challenge).digest();
const malformed = () => new DatabaseError("invalid_passkey_result");

function fromHex(x: unknown) {
  if (typeof x !== "string" || !/^(?:[0-9a-f]{2}){1,1024}$/.test(x)) throw malformed();
  return Buffer.from(x, "hex");
}
function call(db: Database, sql: string, params: unknown[]) {
  return db.transaction(async (c) => {
    const { rows } = await c.query<{ result: unknown }>(sql, params);
    if (rows.length !== 1 || !rows[0] || rows[0].result === undefined) throw malformed();
    return rows[0].result;
  });
}

export async function begin(
  db: Database,
  browser: SessionHandle,
  expected?: Buffer,
): Promise<PasskeyOptions | null> {
  const challenge = randomBytes(32).toString("base64url");
  const result = await call(db, "SELECT tm.passkey_begin($1,$2,$3,$4,$5) AS result", [
    expected ? "enroll" : "login",
    digest(challenge),
    raw(browser),
    expected ?? null,
    expected ? randomBytes(32) : null,
  ]);
  if (result === null) return null;
  if (!result || typeof result !== "object" || !("userHandle" in result) || !("excluded" in result))
    throw malformed();
  if (!expected && result.userHandle === null && result.excluded === null) return { challenge };
  if (!expected || !Array.isArray(result.excluded)) throw malformed();
  const options = {
    challenge,
    userHandle: fromHex(result.userHandle).toString("base64url"),
    exclude: result.excluded.map((x) => fromHex(x).toString("base64url")),
  };
  if (!passkeyOptions(options, true)) throw malformed();
  return options;
}

// A committed claim burns the browser challenge even on failed verification.
// Only its in-process ticket can finalize. No DB connection spans cryptographic work.
export async function claim(
  db: Database,
  kind: Kind,
  browser: SessionHandle,
  challenge: string,
  ticket: Buffer | null,
  identity?: { id: Buffer; user: Buffer },
) {
  const result = await call(db, "SELECT tm.passkey_claim($1,$2,$3,$4,$5,$6) AS result", [
    kind,
    digest(challenge),
    raw(browser),
    ticket,
    identity?.id ?? null,
    identity?.user ?? null,
  ]);
  if (result === null) return null;
  if (
    !result ||
    typeof result !== "object" ||
    !("key" in result) ||
    !("counter" in result) ||
    !("eligible" in result)
  )
    throw malformed();
  if (
    kind === "enroll" &&
    result.key === null &&
    result.counter === null &&
    result.eligible === null
  )
    return { registration: true } as const;
  if (
    kind !== "login" ||
    typeof result.counter !== "number" ||
    !Number.isSafeInteger(result.counter) ||
    result.counter < 0 ||
    result.counter > 4294967295 ||
    typeof result.eligible !== "boolean"
  )
    throw malformed();
  return {
    registration: false,
    publicKey: fromHex(result.key),
    counter: result.counter,
    eligible: result.eligible,
  } as const;
}

type Proof = { counter: number; eligible: boolean; backed: boolean };
type Completion = { challenge: string; ticket: Buffer; browser: SessionHandle };
export async function enroll(
  db: Database,
  c: Completion,
  p: Proof & { id: Buffer; key: Uint8Array; label: string },
) {
  const result = await call(db, "SELECT tm.passkey_enroll($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result", [
    digest(c.challenge),
    c.ticket,
    raw(c.browser),
    p.id,
    Buffer.from(p.key),
    p.counter,
    p.eligible,
    p.backed,
    p.label,
  ]);
  if (typeof result !== "boolean") throw malformed();
  return result;
}
export async function issue(db: Database, c: Completion, p: Proof) {
  const handle = SessionHandle.create();
  const result = await call(db, "SELECT tm.passkey_login($1,$2,$3,$4,$5,$6,$7) AS result", [
    digest(c.challenge),
    c.ticket,
    raw(c.browser),
    raw(handle),
    p.counter,
    p.eligible,
    p.backed,
  ]);
  if (typeof result !== "boolean") throw malformed();
  return result ? handle : null;
}
export async function manage(
  db: Database,
  actor: SessionHandle,
  remove?: { reference: string; expected: Buffer },
) {
  const result = await call(db, "SELECT tm.passkey_manage($1,$2,$3) AS result", [
    raw(actor),
    remove?.reference ?? null,
    remove?.expected ?? null,
  ]);
  if (result !== null && !passkeyList(result)) throw malformed();
  return result;
}
