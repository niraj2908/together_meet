import { meetingRenewal, type MeetingRenewal } from "@together/contracts";
import { profile, verify } from "./accounts.ts";
import { DatabaseError } from "./config.ts";
import type { Connection, Database } from "./pool.ts";
import { SessionHandle } from "./sessions.ts";

export async function renewMeetingOn(
  c: Connection,
  handle: SessionHandle,
  sponsor: SessionHandle | null,
  input: MeetingRenewal,
  expected: Buffer | null,
) {
  if (!meetingRenewal(input) || !!input.currentPassword !== !!expected) return null;
  const next = SessionHandle.create();
  const result = await c.query("SELECT tm.continue_meeting($1,$2,$3,$4,$5,$6,$7,$8) AS expires", [
    SessionHandle.parameter(handle),
    sponsor && SessionHandle.parameter(sponsor),
    input.room,
    input.self,
    input.version,
    input.revision,
    expected,
    SessionHandle.parameter(next),
  ]);
  const value: unknown = result.rows[0]?.expires;
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !/^[1-9]\d{0,15}$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new DatabaseError("invalid_meeting_expiry");
  return { handle: next, expires: Number(value) };
}

export async function renewMeeting(
  db: Database,
  handle: SessionHandle,
  sponsor: SessionHandle | null,
  input: MeetingRenewal,
  allow: (email: string) => boolean,
) {
  const identity = await profile(db, handle);
  if (!identity) return "expired";
  if (!allow(identity.email)) return "limited";
  // Hash outside the critical section. The transaction checks the exact
  // verifier, original session and live device again after waiting.
  const expected = input.currentPassword
    ? await verify(db, identity.email, input.currentPassword)
    : null;
  if (input.currentPassword && !expected) return "invalid_credentials";
  try {
    const updated = await db.transaction((c) =>
      renewMeetingOn(c, handle, sponsor, input, expected),
    );
    return updated ? { ...updated, identity } : "invalid_proof";
  } catch (e) {
    if (e instanceof DatabaseError && e.message === "database_TM001") return "invalid_proof";
    throw e;
  } finally {
    expected?.fill(0);
  }
}
