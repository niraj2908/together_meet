import { createHash, randomBytes } from "node:crypto";
import type { Provider } from "@together/contracts";
import { begin, claim, finish } from "./database/external.ts";
import type { Database } from "./database/pool.ts";
import { SessionHandle } from "./database/sessions.ts";
import { issuers, type Adapter } from "./providers.ts";

export const callbackPath = (provider: Provider) => `/api/v1/auth/callback/${provider}`;
type Context = {
  provider: Provider;
  adapter: Adapter;
  origin: string;
  actor: SessionHandle | null;
  browser: string;
};
const random = () => randomBytes(32).toString("base64url");
const hash = (v: string) => createHash("sha256").update(v).digest();

function attempt(ctx: Context, state: string, flow: string) {
  return {
    provider: ctx.provider,
    state: hash(state),
    browser: hash(JSON.stringify([ctx.origin, ctx.provider, !!ctx.actor, ctx.browser, flow])),
  };
}

export async function authorize(db: Database, ctx: Context, expected: Buffer | null) {
  const verifier = random(),
    nonce = random(),
    state = random();
  const flow = `${verifier}.${nonce}`;
  const redirect = ctx.origin + callbackPath(ctx.provider);
  const destination = ctx.adapter.authorize({
    verifier,
    nonce,
    state,
    redirect,
    link: !!ctx.actor,
  });
  if (!(await begin(db, attempt(ctx, state, flow), ctx.actor, expected))) return null;
  return { flow, destination };
}

// Provider error details are untrusted. Never reflect them or keep the callback URL.
export function callbackParams(provider: Provider, raw: string) {
  const prefix = `${callbackPath(provider)}?`;
  if (
    raw.length > 4096 ||
    !raw.startsWith(prefix) ||
    raw.includes("#") ||
    /%(?![a-f\d]{2})/i.test(raw)
  )
    return null;
  const query = new URLSearchParams(raw.slice(prefix.length));
  const allowed = ["code", "error", "error_description", "error_uri", "state", "iss"];
  if (provider === "google") allowed.push("scope", "authuser", "prompt", "hd");
  for (const key of query.keys())
    if (!allowed.includes(key) || query.getAll(key).length !== 1) return null;
  const state = query.get("state");
  if (
    !state ||
    !SessionHandle.parse(state) ||
    (query.has("iss") && query.get("iss") !== issuers[provider])
  )
    return null;
  const code = query.get("code");
  if (query.has("error"))
    return code === null
      ? { state, code: null, cancelled: query.get("error") === "access_denied" }
      : null;
  if (
    !code ||
    !/^[!-~]{1,2048}$/.test(code) ||
    query.has("error_description") ||
    query.has("error_uri")
  )
    return null;
  return { state, code, cancelled: false };
}

export async function callback(
  db: Database,
  ctx: Context,
  raw: string,
  flow: string,
  open: () => boolean,
) {
  const input = callbackParams(ctx.provider, raw);
  const [verifier, nonce] = flow.split(".");
  if (
    !input ||
    flow.length !== 87 ||
    !verifier ||
    !nonce ||
    !SessionHandle.parse(verifier) ||
    !SessionHandle.parse(nonce)
  )
    return null;
  const a = attempt(ctx, input.state, flow);
  const ticket = randomBytes(32);
  // A cancellation burns the same one-time claim and discards the completion ticket.
  const issued = await claim(db, a, ticket);
  if (!issued) return null;
  if (!input.code) return input.cancelled ? "cancelled" : null;
  // State is spent, no database client is held and an interrupted exchange cannot resume.
  if (!open()) return null;
  const proof = await ctx.adapter.exchange({
    code: input.code,
    state: input.state,
    verifier,
    nonce,
    issued,
    redirect: ctx.origin + callbackPath(ctx.provider),
    link: !!ctx.actor,
  });
  if (!open()) return null;
  const handle = ctx.actor ?? SessionHandle.create();
  if (!(await finish(db, a.state, ticket, proof, handle))) return null;
  return ctx.actor ? "linked" : handle;
}
