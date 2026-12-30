import Fastify, { type FastifyReply } from "fastify";
import {
  health,
  controlPath,
  controls,
  meetingActions,
  planActions,
  plannerPath,
  meetingPath,
  securityActions,
  verificationActions,
  recoveryActions,
  externalActions,
  passkeyActions,
  trialRP,
} from "@together/contracts";
import { host } from "./config.ts";
import { authRoutes, prefix, type LocalAuth } from "./auth.ts";

const headers = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), display-capture=(), geolocation=()",
};

export function createApp(auth?: LocalAuth) {
  const app = Fastify({
    logger: false,
    frameworkErrors(_error, _request, reply: FastifyReply) {
      reply.headers(headers).code(400).send({ error: "bad_request" });
    },
    exposeHeadRoutes: false,
    bodyLimit: 1024,
    connectionTimeout: 10000,
    requestTimeout: 10000,
    keepAliveTimeout: 5000,
    return503OnClosing: false,
    clientErrorHandler(_error, socket) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    },
  });
  let ready = false;
  app.addHook("onReady", async () => {
    ready = true;
  });
  app.addHook("preClose", async () => {
    ready = false;
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.headers(headers);
    const authority = `${auth?.passkeyTrial ? trialRP : host}:${request.socket.localPort ?? auth?.port}`;
    const origin = request.headers.origin;
    if (
      ((request.socket.localPort || auth?.passkeyTrial) && request.headers.host !== authority) ||
      (origin !== undefined && origin !== `http://${authority}`)
    ) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const acceptsJson =
      auth &&
      request.method === "POST" &&
      (controls.some((name) => request.routeOptions.url === controlPath + name) ||
        meetingActions.some((name) => request.routeOptions.url === meetingPath + name) ||
        planActions.some((name) => request.routeOptions.url === plannerPath + name) ||
        [
          "register",
          "login",
          "logout",
          "meeting-renew",
          ...securityActions,
          ...verificationActions,
          ...recoveryActions,
          ...externalActions,
          ...(auth.passkeyTrial ? passkeyActions : []),
        ].some((name) => request.routeOptions.url === `${prefix}/${name}`));
    if (
      request.headers["transfer-encoding"] ||
      (!acceptsJson && Number(request.headers["content-length"] ?? 0) > 0)
    ) {
      return reply.header("connection", "close").code(413).send({ error: "body_not_allowed" });
    }
  });
  app.setErrorHandler((_error, _request, reply) => {
    reply.headers(headers).code(500).send({ error: "internal_error" });
  });
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split("?")[0];
    if (path === "/health/live" || path === "/health/ready") {
      return reply.header("allow", "GET").code(405).send({ error: "method_not_allowed" });
    }
    return reply.code(404).send({ error: "not_found" });
  });
  if (auth) authRoutes(app, auth);
  app.get("/health/live", async () => health.live);
  app.get("/health/ready", async (_request, reply) => {
    if (!ready) return reply.code(503).send(health.unavailable);
    return health.ready;
  });
  return app;
}
