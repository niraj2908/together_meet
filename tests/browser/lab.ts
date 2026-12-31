import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";
import { checkSpace } from "../../tools/resources.ts";

export async function labDocument() {
  // Vite sets NODE_ENV on first build. Keep later lab launches in the
  // caller's original environment, including the production refusal.
  const unset = process.env.NODE_ENV === undefined;
  const compiled = await build({
    configFile: false,
    publicDir: false,
    envDir: false,
    logLevel: "silent",
    build: {
      write: false,
      target: ["safari16", "firefox115", "chrome110"],
      modulePreload: false,
      lib: { entry: resolve("tests/browser/lab-page.ts"), name: "OfflineLab", formats: ["iife"] },
    },
  }).finally(() => {
    if (unset && process.env.NODE_ENV === "production") delete process.env.NODE_ENV;
  });
  const result = Array.isArray(compiled) ? compiled[0] : compiled;
  assert.ok(result && "output" in result && result.output.length === 1);
  const item = result.output[0];
  assert.ok(item?.type === "chunk" && !item.imports.length && !item.dynamicImports.length);
  const js = item.code;
  assert.doesNotMatch(
    js,
    /<\/script|\b(?:RTCPeerConnection|MediaRecorder|getUserMedia|getDisplayMedia|fetch|WebSocket|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon)\b/i,
  );
  const hash = createHash("sha256").update(js).digest("base64");
  return readFileSync("tests/browser/lab.html", "utf8")
    .replace("__HASH__", hash)
    .replace("__SCRIPT__", () => js);
}

if (import.meta.main) {
  const root = resolve(".cache");
  checkSpace("browser", [root]);
  const html = await labDocument();
  mkdirSync(root, { recursive: true });
  const out = mkdtempSync(".cache/device-lab-");
  writeFileSync(resolve(out, "lab.html"), html, { mode: 0o600 });
  // For browsers that accept top-level data: documents. No query or remote host.
  writeFileSync(
    resolve(out, "offline-url.txt"),
    `data:text/html;charset=utf-8;base64,${Buffer.from(html).toString("base64")}`,
    { mode: 0o600 },
  );
  console.log(out, "lab.html", Buffer.byteLength(html), "bytes and offline-url.txt");
}
