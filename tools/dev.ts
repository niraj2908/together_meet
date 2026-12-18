import { extname } from "node:path";
import { build } from "vite";
import { createApp } from "../apps/api/src/app.ts";
import { start } from "../apps/api/src/start.ts";

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
]);

async function diagnostics() {
  // Only serve explicit build outputs. No source tree or disk path resolution on requests.
  const result = await build({ root: "apps/web", logLevel: "silent", build: { write: false } });
  if (Array.isArray(result) || !("output" in result)) throw new Error("Expected one client build");
  const app = createApp();
  for (const item of result.output) {
    const type = contentTypes.get(extname(item.fileName));
    if (!type) throw new Error("Unexpected asset type");
    const body = item.type === "chunk" ? item.code : item.source;
    const path = item.fileName === "index.html" ? "/" : `/${item.fileName}`;
    app.get(path, async (_request, reply) => {
      return reply
        .type(type)
        .header(
          "content-security-policy",
          "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        .send(body);
    });
  }
  return app;
}

await start(diagnostics);
