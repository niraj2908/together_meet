import { extname } from "node:path";
import { PassThrough } from "node:stream";
import { build } from "vite";
import { createApp } from "../apps/api/src/app.ts";
import { port } from "../apps/api/src/config.ts";
import type { OfflineDelivery } from "../apps/api/src/verification.ts";
import type { Adapters } from "../apps/api/src/providers.ts";
import { start } from "../apps/api/src/start.ts";

const contentTypes = new Map([
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
]);

export async function diagnostics(
  offlineDelivery?: OfflineDelivery,
  testProviders?: Adapters,
  passkeyTrial?: true,
) {
  const trial = process.env.TM_DB_TEST;
  if (trial !== undefined && trial !== "isolated") throw new Error("invalid_test_selector");
  // Publish one complete build at a time. Never resolve request paths on disk.
  const app = createApp({
    ...(offlineDelivery ? { offlineDelivery } : {}),
    ...(testProviders ? { testProviders } : {}),
    ...(passkeyTrial ? { passkeyTrial } : {}),
    environment: trial === "isolated" ? "test" : "dev",
    port: port(process.env.API_PORT, 5173),
  });
  const clients = new Set<PassThrough>();
  const initial = Promise.withResolvers<void>();
  let assets = new Map<string, string | Uint8Array>();
  let update = "";
  const watcher = await build({
    root: "apps/web",
    configLoader: "native",
    logLevel: "silent",
    define: { "import.meta.env.TOGETHER_WATCH": "true" },
    build: { write: false, outDir: "node_modules/.vite/dev", watch: { skipWrite: true } },
    plugins: [
      {
        name: "diagnostics-assets",
        // Wait until Vite has resolved preload references and generated HTML.
        generateBundle: {
          order: "post",
          handler(_options, bundle) {
            const next = new Map<string, string | Uint8Array>();
            let entry = "";
            let css = "";
            for (const item of Object.values(bundle)) {
              const path = `/${item.fileName}`;
              if (item.type === "chunk" && item.isEntry) entry = path;
              if (path.endsWith(".css")) css = path;
              next.set(path, item.type === "chunk" ? item.code : item.source);
            }
            if (!entry || !css || !next.has("/index.html")) throw new Error("Incomplete web build");
            assets = next;
            update = `data: ${css}\n\ndata: ${entry}\n\n`;
            for (const client of clients) {
              if (!client.write(update)) {
                clients.delete(client);
                client.end();
              }
            }
            initial.resolve();
          },
        },
      },
    ],
  });
  if (!("on" in watcher)) throw new Error("Expected Vite watch mode");
  watcher.on("event", (event) => {
    if (event.code === "ERROR") {
      initial.reject(event.error);
      console.error("Web build failed. Run pnpm build for diagnostics.");
    }
  });
  try {
    await initial.promise;
  } catch (error) {
    await watcher.close();
    throw error;
  }

  app.addHook("preClose", async () => {
    for (const client of clients) client.end();
    clients.clear();
    await watcher.close();
  });
  app.get("/__updates", async (request, reply) => {
    if (request.headers.accept !== "text/event-stream") return reply.callNotFound();
    // Keep long-lived development streams bounded even when tabs stop reading.
    if (clients.size >= 8) return reply.code(503).send({ error: "updates_busy" });
    reply.raw.setTimeout(0);
    const stream = new PassThrough();
    clients.add(stream);
    reply.raw.once("close", () => clients.delete(stream));
    stream.write(update);
    return reply.type("text/event-stream").send(stream);
  });

  for (const path of ["/", "/join", "/guest", "/host", "/signup", "/security", "/diagnostics"])
    app.get(path, { exposeHeadRoute: path === "/join" }, async (_request, reply) =>
      reply
        .type("text/html; charset=utf-8")
        // The account shell navigates into the lobby without a document reload.
        .header(
          "permissions-policy",
          path === "/diagnostics"
            ? "camera=(), microphone=(), speaker-selection=(), display-capture=(), geolocation=()"
            : "camera=(self), microphone=(self), speaker-selection=(self), display-capture=(), geolocation=()",
        )
        .header("referrer-policy", path === "/join" ? "no-referrer" : "same-origin")
        .header(
          "content-security-policy",
          "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        .send(assets.get("/index.html")),
    );
  app.get("/assets/:file", async (request, reply) => {
    const path = request.url.split("?")[0] ?? "";
    const body = assets.get(path);
    const type = contentTypes.get(extname(path));
    if (!type || !body) return reply.callNotFound();
    return reply.type(type).send(body);
  });
  return app;
}

if (import.meta.main) await start(diagnostics);
