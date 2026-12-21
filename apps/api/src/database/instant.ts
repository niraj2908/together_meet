import { createHash, randomBytes, randomInt } from "node:crypto";
import {
  meetingInput,
  meetingResult,
  type MeetingAction,
  type MeetingBody,
  type MeetingResult,
} from "@together/contracts";
import { DatabaseError } from "./config.ts";
import type { Database } from "./pool.ts";
import { SessionHandle } from "./sessions.ts";

export const reference = () => randomBytes(24).toString("base64url");
export const shortCode = () =>
  Array.from({ length: 12 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[randomInt(32)]).join("");
const hash = (s: string) => createHash("sha256").update(s).digest();
const bytes = (s: SessionHandle | null) => s && SessionHandle.parameter(s);

export type Authority = {
  account: SessionHandle | null;
  pre: SessionHandle | null;
  host: SessionHandle | null;
};
export async function instant(
  db: Database,
  auth: Authority,
  op: MeetingAction,
  input: MeetingBody,
  generate = reference,
): Promise<{ result: MeetingResult; issued?: SessionHandle }> {
  if (!meetingInput(op, input)) return { result: { error: "bad_request" } };
  const grant = op === "restricted" ? SessionHandle.create() : null;
  for (let attempt = 0; ; attempt++) {
    const ref = op === "create" || grant ? generate() : input.room;
    const invitation = op === "invite" ? { reference: generate(), code: shortCode() } : null;
    const locator = invitation?.reference ?? input.locator;
    try {
      return await db.transaction(async (c) => {
        const { rows } = await c.query(
          "SELECT tm.instant($1,$2,$3,$4,$5,$6,$7,$8,$9) AS response",
          [
            op,
            bytes(auth.account),
            bytes(auth.pre),
            bytes(grant ?? auth.host),
            ref ?? null,
            input.key ?? null,
            input.version ?? null,
            locator ? hash(locator) : null,
            invitation ? hash(invitation.code) : bytes(auth.host),
          ],
        );
        const output = rows[0]?.response;
        const created = output?.kind === "host" && output.issued === true;
        if (output?.kind === "host") {
          delete output.issued;
          if (invitation) Object.assign(output, invitation);
        }
        if (!meetingResult(op, output)) throw new DatabaseError("invalid_meeting_result");
        return created && grant ? { result: output, issued: grant } : { result: output };
      }, true);
    } catch (error) {
      if (error instanceof DatabaseError) {
        if (
          error.message === "database_23505" &&
          attempt < 2 &&
          (invitation || op === "create" || grant)
        )
          continue;
        if (error.message === "database_TM001") return { result: { error: "invalid_meeting" } };
      }
      throw error;
    }
  }
}
