import { DatabaseError } from "./config.ts";
import type { Database } from "./pool.ts";
import { SessionHandle } from "./sessions.ts";
import { issuers, type ProviderProof } from "../providers.ts";
import { providers, type Provider } from "@together/contracts";

const bytes = SessionHandle.parameter;
export type Attempt = { provider: Provider; state: Buffer; browser: Buffer };

export function begin(
  db: Database,
  a: Attempt,
  actor: SessionHandle | null,
  expected: Buffer | null,
) {
  return db.transaction(async (c) => {
    const { rows } = await c.query("SELECT tm.external_begin($1,$2,$3,$4,$5) AS ok", [
      issuers[a.provider],
      a.state,
      a.browser,
      actor && bytes(actor),
      expected,
    ]);
    return rows[0]?.ok === true;
  });
}

export function claim(db: Database, a: Attempt, ticket: Buffer) {
  return db.transaction(async (c) => {
    const { rows } = await c.query("SELECT tm.external_claim($1,$2,$3,$4)::text AS issued", [
      issuers[a.provider],
      a.state,
      a.browser,
      ticket,
    ]);
    const issued = Number(rows[0]?.issued);
    return Number.isSafeInteger(issued) && issued > 0 ? issued : null;
  });
}

export function finish(
  db: Database,
  state: Buffer,
  ticket: Buffer,
  proof: ProviderProof,
  session: SessionHandle,
) {
  return db.transaction(async (c) => {
    const { rows } = await c.query("SELECT tm.external_finish($1,$2,$3,$4,$5) AS ok", [
      state,
      ticket,
      proof.subject,
      bytes(session),
      proof.authenticated,
    ]);
    return rows[0]?.ok === true;
  });
}

export function links(
  db: Database,
  actor: SessionHandle,
  unlink?: { provider: Provider; expected: Buffer },
) {
  return db.transaction(async (c) => {
    const { rows } = await c.query("SELECT tm.external_links($1,$2,$3) AS links", [
      bytes(actor),
      unlink ? issuers[unlink.provider] : null,
      unlink?.expected ?? null,
    ]);
    const result: unknown = rows[0]?.links;
    if (result === null) return null;
    if (!Array.isArray(result) || result.length > 2) throw new DatabaseError("invalid_links");
    const linked = providers.filter((p) => result.includes(issuers[p]));
    if (linked.length !== result.length) throw new DatabaseError("invalid_links");
    return linked;
  });
}
