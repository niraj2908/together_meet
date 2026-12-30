import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  canonicalEmail,
  controlPath,
  controls,
  controlInput,
  meetingRenewal,
  meetingActions,
  plannerPath,
  planActions,
  planInput,
  meetingPath,
  meetingInput,
  isAuthResult,
  isCredentials,
  providers,
  externalActions,
  externalInput,
  passkeyActions,
  passkeyInput,
  passkeyLoginActions,
  trialOrigin,
  passwordProblem,
  recoveryActions,
  recoveryInput,
  isRecoveryState,
  verificationActions,
  verificationInput,
  isVerificationState,
  securityActions,
  securityInput,
  type AuthResult,
} from "@together/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  listSessions,
  login,
  profile,
  register,
  secureAccount,
  verify,
} from "./database/accounts.ts";
import { links } from "./database/external.ts";
import { begin, claim, manage } from "./database/passkeys.ts";
import { authorize, callback, callbackPath } from "./external.ts";
import type { Adapters } from "./providers.ts";
import { DatabaseError, type Environment } from "./database/config.ts";
import { control } from "./database/control.ts";
import { renewMeeting } from "./database/continuity.ts";
import { plan } from "./database/planner.ts";
import { RecoveryDispatch, resetPassword } from "./recovery.ts";
import { verification, type OfflineDelivery } from "./verification.ts";
import { Updates, eventFor } from "./updates.ts";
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
  return {
    guest: `${base}guest`,
    host: `${base}host`,
    sid: `${base}account`,
    pre: `${base}pre`,
    flow: `${base}flow`,
  };
}
export function cookie(
  mode: Mode,
  purpose: "guest" | "sid" | "pre" | "host" | "flow",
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

export function budget(individual = 8, total = 40) {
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
    if (used >= total) return false;
    const id = key(address);
    const n = counts.get(id) ?? 0;
    if (n >= individual) return false;
    counts.set(id, n + 1);
    used++;
    return true;
  };
}

// Group assignment needs seven flat strings, other controls at most six. Count lexical strings
// before accepting parsed values so escaped duplicate keys cannot disappear.
function parse(body: Buffer, maximum: number): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  const strings = text.match(/"(?:[^"\\]|\\.)*"/gu)?.length ?? 0;
  const values = Object.values(data);
  if (
    values.length > maximum ||
    strings !== values.length * 2 ||
    values.some((v) => typeof v !== "string")
  )
    throw new Error();
  return data;
}

export type LocalAuth = {
  environment: Environment;
  port: number;
  offlineDelivery?: OfflineDelivery;
  testProviders?: Adapters;
  passkeyTrial?: true;
};

export function authRoutes(app: FastifyInstance, options: LocalAuth) {
  if (
    process.env.NODE_ENV === "production" ||
    !Number.isInteger(options.port) ||
    options.port < 1024 ||
    options.port > 65535
  )
    throw new Error("loopback_auth_only");
  if (
    options.offlineDelivery &&
    (options.environment !== "test" || process.env.TM_DB_TEST !== "isolated")
  )
    throw new Error("isolated_delivery_only");
  if (
    options.testProviders &&
    (options.environment !== "test" || process.env.TM_DB_TEST !== "isolated")
  )
    throw new Error("isolated_providers_only");
  const adapters = options.testProviders ?? {};
  const enabled = providers.filter((p) => !!adapters[p]);
  if (
    options.passkeyTrial &&
    (options.environment !== "test" ||
      process.env.TM_DB_TEST !== "isolated" ||
      !/^[0-9a-f]{16}$/.test(process.env.TM_DB_TRIAL ?? "") ||
      options.port !== 5219 ||
      options.testProviders)
  )
    throw new Error("isolated_passkeys_only");
  const origin = options.passkeyTrial ? trialOrigin : `http://127.0.0.1:${options.port}`;
  const mode = "loopback";
  const cookies = names(mode);
  const allowed = budget();
  const securityBudget = budget();
  const recovery = new RecoveryDispatch();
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
  function retainBrowser(reply: FastifyReply, pre: string) {
    const entry = proofs.get(key(`pre:${pre}`));
    if (entry && entry.until > performance.now()) entry.until = performance.now() + 1800000;
    reply.header("set-cookie", cookie(mode, "pre", pre, 1800));
  }
  function guest(req: FastifyRequest, reply: FastifyReply, reset = false): AuthResult {
    const old = readCookie(req, cookies.pre);
    const pre = !reset && old && SessionHandle.parse(old) ? old : token();
    reply.header("set-cookie", cookie(mode, "pre", pre, 1800));
    return { state: "guest", csrf: proof(`pre:${pre}`) };
  }
  const updates = new Updates();
  app.addHook("preClose", async () => updates.stop());
  app.addHook("onClose", async () => {
    proofs.clear();
    await recovery.stop();
    await Promise.all([issuer?.close(), runtime?.close()]);
  });

  // Only these fixed top-level GET callbacks accept cross-site navigation and a query.
  const callbackBudget = budget(10, 60);
  for (const provider of providers)
    app.get(callbackPath(provider), async (req, reply) => {
      const failed = () =>
        reply
          .code(303)
          .header("location", `${readCookie(req, cookies.sid) ? "/security" : "/"}#provider-error`)
          .send();
      const adapter = adapters[provider];
      const h = req.headers;
      const fields = req.raw.rawHeaders.filter((_, i) => i % 2 === 0).map((x) => x.toLowerCase());
      const sid = readCookie(req, cookies.sid);
      const actor = SessionHandle.parse(sid);
      const browser = sid ?? readCookie(req, cookies.pre);
      const flow = readCookie(req, cookies.flow);
      if (
        !adapter ||
        !flow ||
        !browser ||
        !SessionHandle.parse(browser) ||
        h.host !== origin.slice(7) ||
        fields.filter((k) => k === "host").length !== 1 ||
        fields.some((k) => k === "forwarded" || k.startsWith("x-forwarded-")) ||
        Object.values(cookies).some(
          (name) =>
            (h.cookie ?? "").split(";").filter((v) => v.trim().startsWith(`${name}=`)).length > 1,
        ) ||
        (h["sec-fetch-mode"] !== undefined && h["sec-fetch-mode"] !== "navigate") ||
        !callbackBudget(browser, performance.now())
      )
        return failed();
      const id = key((actor ? "sid:" : "pre:") + browser);
      const entry = proofs.get(id);
      if (!entry || entry.signingIn || entry.until <= performance.now()) return failed();
      entry.signingIn = true;
      try {
        const result = await callback(
          accounts(),
          { provider, adapter, origin, actor, browser },
          req.url,
          flow,
          () => !reply.raw.destroyed && proofs.get(id) === entry && entry.until > performance.now(),
        );
        if (!result) return failed();
        reply.header("set-cookie", cookie(mode, "flow", "", 0));
        if (result === "cancelled" || result === "linked")
          return reply
            .code(303)
            .header("location", `${actor ? "/security" : "/"}#provider-${result}`)
            .send();
        proofs.delete(id);
        reply.header("set-cookie", cookie(mode, "pre", "", 0));
        reply.header(
          "set-cookie",
          cookie(mode, "sid", SessionHandle.parameter(result).toString("base64url"), 1800),
        );
        return reply.code(303).header("location", "/").send();
      } catch {
        return failed();
      } finally {
        entry.signingIn = false;
      }
    });
  app.register(async (routes) => {
    routes.removeAllContentTypeParsers();
    routes.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: limit },
      (_req, body, done) => {
        try {
          if (!Buffer.isBuffer(body)) throw new Error();
          done(
            null,
            parse(
              body,
              _req.url.startsWith(plannerPath)
                ? 8
                : _req.routeOptions.url === `${prefix}/meeting-renew`
                  ? 5
                  : _req.routeOptions.url === `${controlPath}group-assign`
                    ? 7
                    : _req.url.startsWith(controlPath) || _req.url.startsWith(`${prefix}/passkey-`)
                      ? 6
                      : _req.routeOptions.url === `${prefix}/email-confirm` ||
                          _req.routeOptions.url === `${prefix}/reset-password` ||
                          _req.routeOptions.url === `${prefix}/external-link` ||
                          _req.routeOptions.url === `${prefix}/external-unlink`
                        ? 3
                        : 2,
            ),
          );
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
        Object.values(cookies).some((k) => cookieNames.indexOf(k) !== cookieNames.lastIndexOf(k)) ||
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
      if (
        Number(h["content-length"] ?? 0) >
        (req.url.startsWith(plannerPath) ? 2048 : req.url.startsWith(meetingPath) ? 512 : limit)
      )
        return send(reply, 413, { error: "body_too_large" });
      const sid = readCookie(req, cookies.sid);
      const authenticated = req.url.startsWith(meetingPath)
        ? sid !== undefined
        : ![
            "register",
            "login",
            "external-login",
            "external-status",
            ...recoveryActions,
            ...passkeyLoginActions,
          ].some((action) => req.url === `${prefix}/${action}`);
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

    const actions = budget(60, 600);
    const reads = budget(120, 3000);
    const guests = budget(6, 120);
    let executing = 0;
    for (const op of controls) {
      routes.post(controlPath + op, { bodyLimit: 512 }, async (req, reply) => {
        const input = req.body;
        if (!controlInput(op, input)) return send(reply, 400, { error: "bad_request" });
        const sid = readCookie(req, cookies.sid);
        const account = SessionHandle.parse(sid);
        const browser = readCookie(req, cookies.pre);
        const pre = sid === undefined ? SessionHandle.parse(browser) : null;
        if (!account && !pre) return send(reply, 401, { error: "expired" });
        const caller = key(sid ?? browser ?? "");
        const reading = op === "restore" || op === "sync" || op === "watch";
        const allowed = op === "guest" ? guests : reading ? reads : actions;
        if (!allowed(caller, performance.now())) return send(reply, 429, { error: "limited" });
        const auth = {
          account,
          pre,
          host: SessionHandle.parse(readCookie(req, cookies.host)),
          guest: SessionHandle.parse(readCookie(req, cookies.guest)),
        };
        runtime ??= new Database(options.environment);
        const db = runtime;
        const check = async () => {
          if (executing >= 32) throw new DatabaseError("control_busy");
          executing++;
          try {
            return await control(db, auth, op, input);
          } finally {
            executing--;
          }
        };
        const { result, issued } = await check();
        // Only deliberate guest entry or a successful temporary stay may
        // keep the same pre-login binding alive. Watches never refresh it.
        if (
          pre &&
          browser &&
          (issued || (op === "stay" && "kind" in result && result.kind === "snapshot"))
        )
          retainBrowser(reply, browser);
        if (issued)
          reply.header(
            "set-cookie",
            cookie(mode, "guest", SessionHandle.parameter(issued).toString("base64url"), 3600),
          );
        if (!reading && !("error" in result)) {
          const room = "room" in result ? result.room : input.room;
          if (room) updates.notify(room);
        }
        let event = eventFor(result, input.tag);
        if ("kind" in event && event.kind === "unchanged" && input.room) {
          const abort = new AbortController();
          const stop = () => abort.abort();
          if (reply.raw.destroyed) return;
          reply.raw.once("close", stop);
          try {
            if (!(await updates.wait(input.room, caller, abort.signal)))
              return send(reply, 429, { error: "limited" });
          } finally {
            reply.raw.off("close", stop);
          }
          // Repeat full authority checks on both timeout and commit notification.
          event = eventFor((await check()).result, input.tag);
        }
        if ("error" in event)
          return reply
            .code(
              event.error === "expired"
                ? 401
                : event.error === "limited"
                  ? 429
                  : event.error === "invalid_meeting"
                    ? 404
                    : 409,
            )
            .send(event);
        return reply.send(event);
      });
    }
    const creates = budget();
    const joins = budget();
    const invitations = budget();
    const planning = budget(60, 400);
    for (const op of planActions) {
      routes.post(plannerPath + op, { bodyLimit: 2048 }, async (req, reply) => {
        const sid = readCookie(req, cookies.sid);
        const handle = SessionHandle.parse(sid);
        if (!handle || !sid) return send(reply, 401, { error: "expired" });
        const input = req.body;
        if (
          !planning(sid, performance.now()) ||
          (["publish", "code", "target"].includes(op) && !invitations(sid, performance.now())) ||
          (op === "schedule" && !creates(sid, performance.now()))
        )
          return send(reply, 429, { error: "limited" });
        if (!planInput(op, input)) return send(reply, 400, { error: "bad_request" });
        runtime ??= new Database(options.environment);
        const result = await plan(runtime, handle, op, input);
        if ("error" in result)
          return reply
            .code(
              result.error === "limited"
                ? 429
                : result.error === "expired"
                  ? 401
                  : result.error === "unavailable_item"
                    ? 404
                    : result.error === "bad_request" || result.error === "invalid_time"
                      ? 400
                      : 409,
            )
            .send(result);
        if (input.id && op !== "inspect" && input.id.length === 32) updates.notify(input.id);
        return reply.send(result);
      });
    }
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
        if (!("error" in result) && !["home", "state"].includes(action)) {
          const room = "room" in result ? result.room : req.body.room;
          if (room) updates.notify(room);
        }
        if (issued)
          reply.header(
            "set-cookie",
            cookie(mode, "host", SessionHandle.parameter(issued).toString("base64url"), 3600),
          );
        if (issued && pre) retainBrowser(reply, SessionHandle.parameter(pre).toString("base64url"));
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
    routes.post(`${prefix}/meeting-renew`, { bodyLimit: limit }, async (req, reply) => {
      const sid = readCookie(req, cookies.sid);
      const handle = SessionHandle.parse(sid);
      if (!sid || !handle) return send(reply, 401, { error: "expired" });
      if (!meetingRenewal(req.body)) return send(reply, 400, { error: "bad_request" });
      const input = req.body;
      const result = await renewMeeting(
        accounts(),
        handle,
        SessionHandle.parse(readCookie(req, cookies.host)),
        input,
        (email) => securityBudget(email, performance.now()),
      );
      if (typeof result === "string")
        return send(reply, result === "limited" ? 429 : result === "invalid_proof" ? 409 : 401, {
          error: result,
        });
      const next = SessionHandle.parameter(result.handle).toString("base64url");
      proofs.delete(key(`sid:${sid}`));
      updates.detach(key(sid));
      updates.notify(input.room);
      reply.header(
        "set-cookie",
        cookie(mode, "sid", next, Math.max(0, Math.floor((result.expires - Date.now()) / 1000))),
      );
      return send(reply, 200, {
        state: "signed_in",
        ...result.identity,
        csrf: proof(`sid:${next}`),
      });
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
    function clearSession(req: FastifyRequest, reply: FastifyReply, value: string) {
      updates.detach(key(value));
      proofs.delete(key(`sid:${value}`));
      reply.header("set-cookie", cookie(mode, "sid", "", 0));
      return send(reply, 200, guest(req, reply, true));
    }
    routes.get(`${prefix}/sessions`, async (req, reply) => {
      const handle = SessionHandle.parse(readCookie(req, cookies.sid));
      const list = handle && (await listSessions(accounts(), handle));
      return list ? send(reply, 200, list) : send(reply, 401, { error: "expired" });
    });
    const passkeyBudget = budget(24, 120);
    for (const action of options.passkeyTrial ? passkeyActions : []) {
      routes.post(`${prefix}/${action}`, { bodyLimit: limit }, async (req, reply) => {
        const input = passkeyInput(action, req.body);
        if (!input) return send(reply, 400, { error: "bad_request" });
        const sid = readCookie(req, cookies.sid);
        const value = sid ?? readCookie(req, cookies.pre);
        const browser = SessionHandle.parse(value);
        if (!browser || !value) return send(reply, 403, { error: "forbidden" });
        if (!passkeyBudget(value, performance.now())) return send(reply, 429, { error: "limited" });
        const db = accounts();
        const denied = () => send(reply, 401, { error: "invalid_proof" });
        const done = () => send(reply, 200, { state: "updated" });
        switch (input.action) {
          case "passkey-list": {
            const items = await manage(db, browser);
            return items
              ? reply.send({ state: "passkeys", items })
              : send(reply, 401, { error: "expired" });
          }
          case "passkey-enroll":
          case "passkey-remove": {
            const identity = await profile(db, browser);
            if (!identity) return send(reply, 401, { error: "expired" });
            if (!identity.verified) return denied();
            if (!securityBudget(identity.email, performance.now()))
              return send(reply, 429, { error: "limited" });
            const expected = await verify(db, identity.email, input.currentPassword);
            if (!expected) return send(reply, 401, { error: "invalid_credentials" });
            if (input.action === "passkey-remove") {
              const result = await manage(db, browser, { expected, reference: input.reference });
              return result ? clearSession(req, reply, value) : denied();
            }
            const options = await begin(db, browser, expected);
            return options ? reply.send({ state: "options", options }) : denied();
          }
          case "passkey-login": {
            const options = await begin(db, browser);
            return options ? reply.send({ state: "options", options }) : denied();
          }
          case "passkey-cancel-login":
          case "passkey-cancel-enrollment":
            await claim(
              db,
              input.action === "passkey-cancel-login" ? "login" : "enroll",
              browser,
              input.challenge,
              null,
            );
            return done();
          case "passkey-register": {
            const { registerPasskey } = await import("./passkeys.ts");
            return (await registerPasskey(db, browser, input)) ? done() : denied();
          }
          case "passkey-assert": {
            const id = key(`pre:${value}`);
            const entry = proofs.get(id);
            if (
              !entry ||
              entry.signingIn ||
              entry.until <= performance.now() ||
              entry.value !== req.headers["x-csrf-token"]
            )
              return send(reply, 403, { error: "forbidden" });
            entry.signingIn = true;
            try {
              const { authenticatePasskey } = await import("./passkeys.ts");
              const handle = await authenticatePasskey(db, browser, input);
              if (!handle || proofs.get(id) !== entry || entry.until <= performance.now())
                return denied();
              proofs.delete(id);
              reply.header("set-cookie", cookie(mode, "pre", "", 0));
              reply.header(
                "set-cookie",
                cookie(mode, "sid", SessionHandle.parameter(handle).toString("base64url"), 1800),
              );
              return done();
            } finally {
              entry.signingIn = false;
            }
          }
        }
      });
    }
    const startBudget = budget(8, 60);
    for (const action of externalActions) {
      routes.post(`${prefix}/${action}`, { bodyLimit: limit }, async (req, reply) => {
        const input = externalInput(action, req.body);
        if (!input) return send(reply, 400, { error: "bad_request" });
        const sid = readCookie(req, cookies.sid);
        const actor = SessionHandle.parse(sid);
        const browser = sid ?? readCookie(req, cookies.pre);
        if (!browser || !SessionHandle.parse(browser))
          return send(reply, 403, { error: "forbidden" });
        if (input.action === "external-status")
          return reply.send({ state: "providers", enabled, linked: [] });
        if (!reads(browser, performance.now())) return send(reply, 429, { error: "limited" });
        if (input.action === "external-list") {
          if (!actor) return send(reply, 401, { error: "expired" });
          const linked = enabled.length ? await links(accounts(), actor) : null;
          if (!linked && !(await profile(accounts(), actor)))
            return send(reply, 401, { error: "expired" });
          return reply.send({
            state: "providers",
            enabled: linked ? enabled : [],
            linked: linked ?? [],
          });
        }
        if (!("provider" in input)) return send(reply, 400, { error: "bad_request" });
        const provider = input.provider;
        const adapter = adapters[provider];
        if (!startBudget(browser, performance.now())) return send(reply, 429, { error: "limited" });
        if (!adapter || (input.action === "external-link" && provider !== "google"))
          return send(reply, 403, { error: "forbidden" });
        let expected: Buffer | null = null;
        if (input.action !== "external-login") {
          if (!actor || !sid) return send(reply, 401, { error: "expired" });
          const identity = await profile(accounts(), actor);
          if (!identity) return send(reply, 401, { error: "expired" });
          if (!securityBudget(identity.email, performance.now()))
            return send(reply, 429, { error: "limited" });
          expected = await verify(accounts(), identity.email, input.currentPassword);
          if (!expected) return send(reply, 401, { error: "invalid_credentials" });
          if (input.action === "external-unlink") {
            if (!(await links(accounts(), actor, { provider, expected })))
              return send(reply, 403, { error: "forbidden" });
            return clearSession(req, reply, sid);
          }
        }
        const start = await authorize(
          accounts(),
          { provider, adapter, origin, actor, browser },
          expected,
        );
        if (!start) return send(reply, 403, { error: "forbidden" });
        reply.header("set-cookie", cookie(mode, "flow", start.flow, 300));
        // Isolated harness navigates only to its own consent fixture. No live credentials.
        const url = `/__test/consent?provider=${provider}&${start.destination.searchParams.toString()}`;
        return reply.send({ state: "consent", url });
      });
    }
    const resetBudget = budget(10, 60);
    const sendBudget = budget(5, 30);
    for (const action of recoveryActions) {
      routes.post(`${prefix}/${action}`, { bodyLimit: limit }, async (req, reply) => {
        const browser = readCookie(req, cookies.pre);
        if (!browser || !SessionHandle.parse(browser))
          return send(reply, 403, { error: "forbidden" });
        const input = recoveryInput(action, req.body);
        if (!input) return send(reply, 400, { error: "bad_request" });
        const allowed = input.action === "forgot-password" ? sendBudget : resetBudget;
        if (!allowed(browser, performance.now())) return send(reply, 429, { error: "limited" });
        const adapter = options.offlineDelivery;
        if (adapter && input.action === "reset-password") {
          const result = await resetPassword(
            accounts(),
            input.email,
            input.code,
            input.newPassword,
          );
          return result === "updated"
            ? send(reply, 200, { state: "updated" })
            : send(reply, 400, { error: result });
        }
        const requested = adapter && input.action === "forgot-password";
        if (adapter && input.action === "forgot-password")
          recovery.submit(accounts(), input.email, adapter);
        const result = {
          state: !adapter ? "recovery_disabled" : requested ? "requested" : "offline_test",
        };
        if (!isRecoveryState(result)) throw new DatabaseError("invalid_recovery_state");
        return reply.code(requested ? 202 : 200).send(result);
      });
    }
    const verificationBudget = budget(20, 120);
    for (const action of verificationActions) {
      routes.post(`${prefix}/${action}`, { bodyLimit: limit }, async (req, reply) => {
        const value = readCookie(req, cookies.sid);
        const handle = SessionHandle.parse(value);
        if (!value || !handle) return send(reply, 401, { error: "expired" });
        const input = verificationInput(action, req.body);
        if (!input) return send(reply, 400, { error: "bad_request" });
        if (!verificationBudget(value, performance.now()))
          return send(reply, 429, { error: "limited" });
        const result = await verification(
          accounts(),
          handle,
          input,
          options.offlineDelivery,
          (email) => securityBudget(email, performance.now()),
        );
        if (isVerificationState(result)) return reply.send(result);
        if (result === "confirmed" && action === "email-confirm")
          return clearSession(req, reply, value);
        if (result === "dispatch" || result === "confirmed")
          throw new DatabaseError("invalid_email_transition");
        if (result === "invalid_proof") return send(reply, 400, { error: "invalid_proof" });
        const status =
          result === "limited"
            ? 429
            : result === "expired" || result === "invalid_credentials"
              ? 401
              : 400;
        return send(reply, status, { error: result });
      });
    }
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
          return action === "change-password" ||
            action === "delete-account" ||
            action === "revoke-all"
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
