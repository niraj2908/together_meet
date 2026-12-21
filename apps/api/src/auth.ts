import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  canonicalEmail,
  meetingActions,
  meetingPath,
  meetingInput,
  isAuthResult,
  isCredentials,
  passwordProblem,
  securityActions,
  securityInput,
  type AuthResult,
} from "@together/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { listSessions, login, profile, register, secureAccount } from "./database/accounts.ts";
import { DatabaseError, type Environment } from "./database/config.ts";
import { instant } from "./database/instant.ts";
import { Database } from "./database/pool.ts";
import { SessionHandle, sessions } from "./database/sessions.ts";

export const prefix = "/api/v1/auth";
const limit = 8192;
const token = () => randomBytes(32).toString("base64url");
const key = (value: string) => createHash("sha256").update(value).digest("hex");
type Mode = "loopback" | "https";
function names(mode: Mode) {
  const base = mode === "https" ? "__Host-tm-" : "tm-local-";
  return { host: `${base}host`, sid: `${base}account`, pre: `${base}pre` };
}
export function cookie(
  mode: Mode,
  purpose: "sid" | "pre" | "host",
  value: string,
  seconds: number,
) {
  return `${names(mode)[purpose]}=${value}; Max-Age=${seconds}; Path=/; HttpOnly; SameSite=Lax${mode === "https" ? "; Secure" : ""}`;
}
function readCookie(req: FastifyRequest, name: string) {
  const pairs = (req.headers.cookie ?? "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x.startsWith(`${name}=`));
  return pairs.length === 1 ? pairs[0]?.slice(name.length + 1) : undefined;
}

function send(reply: FastifyReply, status: number, result: AuthResult) {
  if (!isAuthResult(result)) throw new DatabaseError("invalid_auth_response");
  return reply.code(status).send(result);
}

export function budget() {
  // Bounded aggregate and per-address limits for one loopback process.
  let start = -Infinity;
  let used = 0;
  const counts = new Map<string, number>();
  return (address: string, now: number) => {
    if (now - start >= 60000) {
      counts.clear();
      used = 0;
      start = now;
    }
    if (used >= 40) return false;
    const id = key(address);
    const n = counts.get(id) ?? 0;
    if (n >= 8) return false;
    counts.set(id, n + 1);
    used++;
    return true;
  };
}

// Only up to two flat string fields are valid. Count lexical strings
// before accepting parsed values so escaped duplicate keys cannot disappear.
function parse(body: Buffer): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  const strings = text.match(/"(?:[^"\\]|\\.)*"/gu)?.length ?? 0;
  const values = Object.values(data);
  if (
    values.length > 2 ||
    strings !== values.length * 2 ||
    values.some((v) => typeof v !== "string")
  )
    throw new Error();
  return data;
}

export type LocalAuth = { environment: Environment; port: number };

export function authRoutes(app: FastifyInstance, options: LocalAuth) {
  if (
    process.env.NODE_ENV === "production" ||
    !Number.isInteger(options.port) ||
    options.port < 1024 ||
    options.port > 65535
  )
    throw new Error("loopback_auth_only");
  const origin = `http://127.0.0.1:${options.port}`;
  const mode = "loopback";
  const cookies = names(mode);
  const allowed = budget();
  const securityBudget = budget();
  let issuer: Database | undefined;
  let runtime: Database | undefined;
  const accounts = () => (issuer ??= new Database(options.environment, "issuer"));
  const proofs = new Map<string, { value: string; until: number; signingIn?: boolean }>();
  function proof(binding: string) {
    const id = key(binding);
    const current = proofs.get(id);
    if (current && current.until > performance.now()) return current.value;
    if (proofs.size >= 1024) proofs.delete(proofs.keys().next().value as string);
    const value = token();
    proofs.set(id, { value, until: performance.now() + 1800000 });
    return value;
  }
  function guest(req: FastifyRequest, reply: FastifyReply, reset = false): AuthResult {
    const old = readCookie(req, cookies.pre);
    const pre = !reset && old && SessionHandle.parse(old) ? old : token();
    reply.header("set-cookie", cookie(mode, "pre", pre, 1800));
    return { state: "guest", csrf: proof(`pre:${pre}`) };
  }
  app.addHook("onClose", async () => {
    proofs.clear();
    await Promise.all([issuer?.close(), runtime?.close()]);
  });

  app.register(async (routes) => {
    routes.removeAllContentTypeParsers();
    routes.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: limit },
      (_req, body, done) => {
        try {
          if (!Buffer.isBuffer(body)) throw new Error();
          done(null, parse(body));
        } catch {
          done(new Error("invalid_json"));
        }
      },
    );
    routes.setErrorHandler((error, _req, reply) => {
      if (error instanceof DatabaseError)
        return error.message === "hash_busy"
          ? send(reply, 429, { error: "limited" })
          : send(reply, 503, { error: "unavailable" });
      if (error instanceof Error && "code" in error && error.code === "FST_ERR_CTP_BODY_TOO_LARGE")
        return send(reply, 413, { error: "body_too_large" });
      if (
        error instanceof Error &&
        (error.message === "invalid_json" ||
          ("code" in error && error.code === "FST_ERR_CTP_INVALID_CONTENT_LENGTH"))
      )
        return send(reply, 400, { error: "bad_request" });
      return send(reply, 503, { error: "unavailable" });
    });
    routes.addHook("onRequest", async (req, reply) => {
      const h = req.headers;
      const fields = req.raw.rawHeaders
        .filter((_, index) => index % 2 === 0)
        .map((k) => k.toLowerCase());
      const ambiguous = ["content-type", "origin", "host", "x-csrf-token"].some(
        (k) => fields.indexOf(k) !== fields.lastIndexOf(k),
      );
      const cookieNames = (h.cookie ?? "").split(";").map((v) => v.trim().split("=")[0]);
      if (
        ambiguous ||
        [cookies.sid, cookies.pre, cookies.host].some(
          (k) => cookieNames.indexOf(k) !== cookieNames.lastIndexOf(k),
        ) ||
        req.url !== req.routeOptions.url ||
        h.host !== origin.slice(7) ||
        Object.keys(h).some((k) => k === "forwarded" || k.startsWith("x-forwarded-")) ||
        (h["sec-fetch-site"] !== undefined && h["sec-fetch-site"] !== "same-origin")
      )
        return send(reply, 403, { error: "forbidden" });
      if (req.method === "GET") return;
      if (h.origin !== origin) return send(reply, 403, { error: "forbidden" });
      if (
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h["content-type"] ?? "") ||
        h["content-encoding"] !== undefined
      )
        return send(reply, 415, { error: "invalid_type" });
      if (Number(h["content-length"] ?? 0) > (req.url.startsWith(meetingPath) ? 512 : limit))
        return send(reply, 413, { error: "body_too_large" });
      const sid = readCookie(req, cookies.sid);
      const authenticated = req.url.startsWith(meetingPath)
        ? sid !== undefined
        : req.url !== `${prefix}/register` && req.url !== `${prefix}/login`;
      const binding = authenticated ? sid : readCookie(req, cookies.pre);
      const header = h["x-csrf-token"];
      const expected = binding
        ? proofs.get(key((authenticated ? "sid:" : "pre:") + binding))
        : null;
      if (
        (!authenticated && sid !== undefined) ||
        !expected ||
        expected.until <= performance.now() ||
        typeof header !== "string" ||
        !/^[\w-]{43}$/.test(header) ||
        !timingSafeEqual(Buffer.from(header), Buffer.from(expected.value))
      )
        return send(reply, 403, { error: "forbidden" });
    });

    const creates = budget();
    const joins = budget();
    const invitations = budget();
    for (const action of meetingActions) {
      routes.post(meetingPath + action, { bodyLimit: 512 }, async (req, reply) => {
        if (!meetingInput(action, req.body)) return send(reply, 400, { error: "bad_request" });
        const sid = readCookie(req, cookies.sid);
        const account = SessionHandle.parse(sid);
        const pre = sid === undefined ? SessionHandle.parse(readCookie(req, cookies.pre)) : null;
        if (!pre && !account) return send(reply, 401, { error: "expired" });
        if (
          ((action === "create" || action === "restricted") &&
            !creates(sid ?? "loopback", performance.now())) ||
          (action === "invite" && !invitations(sid ?? "loopback", performance.now())) ||
          (action === "join" && !joins(sid ?? "loopback", performance.now()))
        )
          return send(reply, 429, { error: "limited" });
        runtime ??= new Database(options.environment);
        const { result, issued } = await instant(
          runtime,
          { account, pre, host: SessionHandle.parse(readCookie(req, cookies.host)) },
          action,
          req.body,
        );
        if (issued)
          reply.header(
            "set-cookie",
            cookie(mode, "host", SessionHandle.parameter(issued).toString("base64url"), 3600),
          );
        const status =
          "error" in result
            ? result.error === "expired"
              ? 401
              : result.error === "limited"
                ? 429
                : 404
            : 200;
        return reply.code(status).send(result);
      });
    }
    routes.get(`${prefix}/session`, async (req, reply) => {
      const value = readCookie(req, cookies.sid);
      const handle = SessionHandle.parse(value);
      if (handle && value) {
        const identity = await profile(accounts(), handle);
        if (identity)
          return send(reply, 200, { state: "signed_in", ...identity, csrf: proof(`sid:${value}`) });
      }
      if (value !== undefined) reply.header("set-cookie", cookie(mode, "sid", "", 0));
      return send(reply, 200, guest(req, reply));
    });
    function clearSession(req: FastifyRequest, reply: FastifyReply, value: string) {
      proofs.delete(key(`sid:${value}`));
      reply.header("set-cookie", cookie(mode, "sid", "", 0));
      return send(reply, 200, guest(req, reply, true));
    }
    routes.get(`${prefix}/sessions`, async (req, reply) => {
      const handle = SessionHandle.parse(readCookie(req, cookies.sid));
      const list = handle && (await listSessions(accounts(), handle));
      return list ? send(reply, 200, list) : send(reply, 401, { error: "expired" });
    });
    for (const action of securityActions) {
      routes.post(`${prefix}/${action}`, { bodyLimit: limit }, async (req, reply) => {
        const value = readCookie(req, cookies.sid);
        const handle = SessionHandle.parse(value);
        if (!handle || !value) return send(reply, 401, { error: "expired" });
        const input = securityInput(action, req.body);
        if (!input) return send(reply, 400, { error: "bad_request" });
        const result = await secureAccount(accounts(), handle, input, (email) =>
          securityBudget(email, performance.now()),
        );
        if (result === "updated") {
          return action === "change-password" || action === "revoke-all"
            ? clearSession(req, reply, value)
            : send(reply, 200, { state: "updated" });
        }
        const status =
          result === "expired" || result === "invalid_credentials"
            ? 401
            : result === "limited"
              ? 429
              : result === "missing_session"
                ? 404
                : 400;
        return send(reply, status, { error: result });
      });
    }
    for (const kind of ["register", "login", "logout"] as const) {
      routes.post(`${prefix}/${kind}`, { bodyLimit: limit }, async (req, reply) => {
        if (kind === "logout") {
          if (!req.body || typeof req.body !== "object" || Object.keys(req.body).length !== 0)
            return send(reply, 400, { error: "bad_request" });
          const value = readCookie(req, cookies.sid);
          const handle = SessionHandle.parse(value);
          if (!handle || !value) return send(reply, 403, { error: "forbidden" });
          runtime ??= new Database(options.environment);
          await sessions(runtime).logout(handle);
          return clearSession(req, reply, value);
        }
        if (!isCredentials(req.body)) return send(reply, 400, { error: "bad_request" });
        const email = canonicalEmail(req.body.email);
        if (!email) return send(reply, 400, { error: "invalid_email" });
        const password = req.body.password;
        const problem = passwordProblem(password);
        if (kind === "register" && problem) return send(reply, 400, { error: problem });
        if (!password || problem === "password_size")
          return send(reply, 400, { error: "bad_request" });
        if (!allowed(email, performance.now())) return send(reply, 429, { error: "limited" });
        if (kind === "register") {
          await register(accounts(), email, password);
          return send(reply, 202, { state: "registered" });
        }
        // A second login using the same pre-auth proof may have passed
        // onRequest while the first request was still reading its body.
        const id = key(`pre:${readCookie(req, cookies.pre)}`);
        const entry = proofs.get(id);
        if (
          !entry ||
          entry.signingIn ||
          entry.until <= performance.now() ||
          entry.value !== req.headers["x-csrf-token"]
        )
          return send(reply, 403, { error: "forbidden" });
        entry.signingIn = true;
        let result: Awaited<ReturnType<typeof login>>;
        try {
          result = await login(accounts(), email, password);
        } finally {
          entry.signingIn = false;
        }
        if (!result) return send(reply, 401, { error: "invalid_credentials" });
        proofs.delete(id);
        const identity = await profile(accounts(), result.handle);
        if (!identity) return send(reply, 401, { error: "expired" });
        const sid = SessionHandle.parameter(result.handle).toString("base64url");
        reply.header("set-cookie", cookie(mode, "pre", "", 0));
        reply.header(
          "set-cookie",
          cookie(
            mode,
            "sid",
            sid,
            Math.max(0, Math.floor((result.info.expires - Date.now()) / 1000)),
          ),
        );
        return send(reply, 200, {
          state: "signed_in",
          ...identity,
          csrf: proof(`sid:${sid}`),
        });
      });
    }
  });
}
