import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { layers } from "../apps/web/src/media/adaptive.ts";
import { labDocument } from "./browser/lab.ts";

test("portable lab pins its only script and has no external asset, capture, network or persistence entry point", async () => {
  const html = await labDocument();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  const source = scripts[0]?.[1];
  assert.ok(source);
  const digest = createHash("sha256").update(source).digest("base64");
  assert.ok(
    html.includes(
      `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; script-src 'sha256-${digest}'`,
    ),
  );
  assert.doesNotMatch(
    html,
    /\b(?:src|href|action|srcset)\s*=|@import|\burl\(|https?:\/\/|__HASH__|__SCRIPT__/i,
  );
  assert.doesNotMatch(
    source,
    /\b(?:mediaDevices|RTCPeerConnection|MediaRecorder|XMLHttpRequest|sendBeacon|fetch|EventSource|WebTransport|WebSocket|localStorage|sessionStorage|indexedDB|caches|serviceWorker|cookie|userAgent)\b/i,
  );
  assert.match(html, /id="status" role="status"/);
  for (const [i, layer] of layers.entries())
    assert.ok(html.includes(`value="${i}">${layer.height}p · ${layer.fps} fps`));
});
