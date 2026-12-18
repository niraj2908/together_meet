import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  canonicalEmail,
  isAuthResult,
  isCredentials,
  passwordProblem,
  type AuthResult,
} from "@together/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { login, profile, register } from "./database/accounts.ts";
import { DatabaseError, type Environment } from "./database/config.ts";
import { Database } from "./database/pool.ts";
import { SessionHandle, sessions } from "./database/sessions.ts";

export const prefix = "/api/v1/auth";
const limit = 8192;
const token = () => randomBytes(32).toString("base64url");
const key = (value: string) => createHash("sha256").update(value).digest("hex");
type Mode = "loopback" | "https";
function names(mode: Mode) {
  const base = mode === "https" ? "__Host-tm-" : "tm-local-";
  return { sid: `${base}account`, pre: `${base}pre` };
}
export function cookie(mode: Mode, purpose: "sid" | "pre", value: string, seconds: number) {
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

// Only a flat string pair or an empty object is valid. Count lexical strings
// before accepting parsed values so escaped duplicate keys cannot disappear.
function parse(body: Buffer): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  const strings = text.match(/"(?:[^"\\]|\\.)*"/gu)?.length ?? 0;
  if (strings === 0 && Object.keys(data).length === 0) return data;
  if (strings !== 4 || !isCredentials(data)) throw new Error();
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
        [cookies.sid, cookies.pre].some(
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
      if (Number(h["content-length"] ?? 0) > limit)
        return send(reply, 413, { error: "body_too_large" });
      const logout = req.url === `${prefix}/logout`;
      const sid = readCookie(req, cookies.sid);
      const binding = logout ? sid : readCookie(req, cookies.pre);
      const header = h["x-csrf-token"];
      const expected = binding ? proofs.get(key((logout ? "sid:" : "pre:") + binding)) : null;
      if (
        (!logout && sid !== undefined) ||
        !expected ||
        expected.until <= performance.now() ||
        typeof header !== "string" ||
        !/^[\w-]{43}$/.test(header) ||
        !timingSafeEqual(Buffer.from(header), Buffer.from(expected.value))
      )
        return send(reply, 403, { error: "forbidden" });
    });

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
          proofs.delete(key(`sid:${value}`));
          reply.header("set-cookie", cookie(mode, "sid", "", 0));
          return send(reply, 200, guest(req, reply, true));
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
          email,
          verified: false,
          csrf: proof(`sid:${sid}`),
        });
      });
    }
  });
}
