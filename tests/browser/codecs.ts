// Standalone opt-in lab. The browser opens a blank local document, never the app.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { layers } from "../../apps/web/src/media/adaptive.ts";
import { assess, type Evidence, recommend } from "../../apps/web/src/media/codec.ts";
import { checkSpace } from "../../tools/resources.ts";
import { replay } from "../media/trace.ts";
import { measureCodec } from "./codec-metrics.ts";
import { sample } from "./codec-sample.ts";
import { hybrid } from "./hybrid.ts";

const root = resolve(".cache");
checkSpace("browser", [root]);
const portable = process.argv.includes("--hybrid")
  ? await (await import("./lab.ts")).labDocument()
  : null;
const opaque = portable
  ? `data:text/html;charset=utf-8;base64,${Buffer.from(portable).toString("base64")}`
  : null;
mkdirSync(root, { recursive: true });
const profile = mkdtempSync(resolve(root, "offline-codecs-"));
const page = resolve(profile, "empty.html");
writeFileSync(
  page,
  portable ??
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'">`,
);
const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [
    "--headless",
    "--remote-debugging-pipe",
    "--disable-background-networking",
    "--disable-extensions",
    "--disable-component-update",
    "--no-first-run",
    "--disable-sync",
    "--no-default-browser-check",
    "--mute-audio",
    "--use-fake-device-for-media-stream",
    "--deny-permission-prompts",
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--disk-cache-size=1",
    "--disable-gpu-shader-disk-cache",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
);
const closed = new Promise<void>((done) => chrome.once("close", () => done()));
const writer = chrome.stdio[3],
  reader = chrome.stdio[4];
assert.ok(reader && "setEncoding" in reader && writer && "write" in writer);
type Reply = {
  sessionId: string;
  targetId: string;
  product: string;
  result: { value: unknown };
  exceptionDetails?: { exception?: { description?: string } };
  processInfo: { id: number; cpuTime: number }[];
};
let serial = 0,
  buffer = "",
  session: string | undefined,
  requests = 0;
const pending = new Map<number, (msg: { error?: unknown; result: Reply }) => void>();
reader.setEncoding("utf8").on("data", (text: string) => {
  buffer += text;
  for (let pos = buffer.indexOf("\0"); pos >= 0; pos = buffer.indexOf("\0")) {
    const message = JSON.parse(buffer.slice(0, pos));
    buffer = buffer.slice(pos + 1);
    if (
      message.method === "Network.webSocketCreated" ||
      (message.method === "Network.requestWillBeSent" &&
        message.params.request.url !== pathToFileURL(page).href &&
        !(opaque && message.params.type === "Document" && message.params.request.url === opaque))
    )
      requests++;
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  }
});
chrome.on("error", () => writer.destroy());
function call(method: string, params: Record<string, unknown> = {}, sessionId = session) {
  return new Promise<Reply>((ok, fail) => {
    const id = ++serial;
    const timer = setTimeout(() => {
      pending.delete(id);
      fail(Error(method));
    }, 15000);
    pending.set(id, (m) => {
      clearTimeout(timer);
      if (m.error) fail(Error(method));
      else ok(m.result);
    });
    if (writer && "write" in writer)
      writer.write(
        `${JSON.stringify({ id, method, params, sessionId: sessionId || undefined })}\0`,
      );
  });
}
async function view<T>(expression: string) {
  const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails)
    throw Error(
      r.exceptionDetails.exception?.description?.split("\n")[0]?.slice(0, 180) ??
        "offline page failed",
    );
  return r.result.value as T;
}
async function resources() {
  const { processInfo } = await call("SystemInfo.getProcessInfo", {}, "");
  const live = processInfo.filter((x) => x.id > 0);
  assert.ok(live.length && live.some((x) => x.id === chrome.pid));
  const rss = execFileSync("ps", ["-o", "rss=", "-p", live.map((x) => x.id).join(",")], {
    encoding: "utf8",
  })
    .trim()
    .split(/\s+/)
    .reduce((sum, r) => sum + Number(r) / 1024, 0);
  assert.ok(rss > 0 && rss < 2048, "browser memory budget");
  return { cpu: new Map(live.map((x) => [x.id, x.cpuTime * 1000])), rss };
}
const round = (x: number) => Number(x.toFixed(2));
try {
  const product = (await call("Browser.getVersion")).product;
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  session = (await call("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  await call("Network.enable");
  await call("Page.bringToFront");
  await call("Network.setBlockedURLs", { urls: ["http:*", "https:*", "ws:*", "wss:*"] });
  await call("Page.navigate", { url: pathToFileURL(page).href });
  for (
    let i = 0;
    i < 100 && !(await view("location.protocol==='file:'&&document.readyState==='complete'"));
    i++
  )
    await new Promise((done) => setTimeout(done, 25));
  await call("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  assert.ok(await view(`isSecureContext && location.protocol==="file:" && !navigator.onLine`));
  const storage =
    "Promise.all([indexedDB.databases(),caches.keys()]).then(([db,c])=>db.length+c.length+localStorage.length+sessionStorage.length)";
  assert.equal(await view(storage), 0);
  await view(`(()=>{
   globalThis.attempts=0;
   for(const [owner,name] of [[window,"RTCPeerConnection"],[navigator.mediaDevices,"getUserMedia"],[navigator.mediaDevices,"getDisplayMedia"],[window,"MediaRecorder"]])
     if(owner)Object.defineProperty(owner,name,{value:function(){globalThis.attempts++; throw Error("forbidden");}});
  })()`);
  if (opaque) {
    await hybrid(call, view);
    assert.equal(await view(storage), 0);
    assert.equal(await view("globalThis.attempts"), 0);
    // Exercise the real opaque-origin launch path reported by the owner.
    await call("Page.navigate", { url: opaque });
    for (let i = 0; i < 100; i++) {
      if (await view("location.protocol==='data:' && document.readyState==='complete'")) break;
      await new Promise((done) => setTimeout(done, 25));
    }
    assert.ok(
      await view(`(()=>{
      const el=id=>document.getElementById(id);
      if(location.protocol!=="data:"||isSecureContext||!el("run").disabled||!el("suite").disabled||
        el("timing").disabled||el("trace").disabled||!el("context").textContent.includes("Insecure"))return false;
      el("export").click();
      const data=JSON.parse(el("report").value);
      return data.secureContext===false && data.unavailable==="insecure-context" &&
        !("audioAPI" in data) && el("copy").disabled;
    })()`),
    );
    assert.equal(requests, 0);
    console.log(product, "zero non-document requests, capture/peer attempts and storage entries");
  } else await codecs(product, storage);
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null)
    writer.write(`${JSON.stringify({ id: ++serial, method: "Browser.close" })}\0`);
  const timeout = setTimeout(() => chrome.kill("SIGKILL"), 3000);
  await closed;
  clearTimeout(timeout);
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}

async function codecs(product: string, storage: string) {
  const source = `((measureCodec)=>(${sample.toString()}))(${measureCodec.toString()})`;
  const idle = await resources();
  const sizes = new Map<number, number[]>();
  const evidence: Evidence[] = [];
  let peak = idle.rss;
  console.log(product, "idle MiB", round(peak));
  for (const mode of ["batch", "paced", "extended"] as const)
    for (const codec of ["opus", "vp8", "vp09.00.40.08", "avc1.42E028", "av01.0.08M.08"]) {
      for (const { width, height, fps, kbps } of codec === "opus"
        ? [16, 24].map((kbps) => ({ width: 0, height: 0, fps: 50, kbps }))
        : layers) {
        if (
          mode === "extended" &&
          !((codec === "vp8" && height === 720) || (codec === "opus" && kbps === 24))
        )
          continue;
        const before = await resources();
        const result = await view<Awaited<ReturnType<typeof sample>>>(
          `${source}(${JSON.stringify(codec)},${width},${height},${fps},${kbps},undefined,"${mode}")`,
        );
        const after = await resources();
        peak = Math.max(peak, after.rss);
        assert.equal(requests, 0);
        const key = `${mode}-${codec}-${height || kbps}`;
        if (!("sizes" in result)) {
          console.log(key, result.status);
          evidence.push({
            codec,
            height,
            fps,
            kbps,
            supported: false,
            submitted: 0,
            decodedFrames: 0,
          });
          continue;
        }
        assert.ok(result.closed && result.delivered && result.sizes.every((n) => n > 0));
        // Keep only chunk lengths. Opus padding after the last full 20 ms
        // interval counts in the lab total, outside the repeating replay window.
        if (
          mode === "batch" &&
          ((codec === "opus" && kbps === 24) || codec === "vp8") &&
          !(result.missingFrames ?? result.missingSamples) &&
          !result.duplicateChunks &&
          !result.duplicateFrames
        )
          sizes.set(height, result.sizes);
        let cpu = 0;
        for (const [id, ms] of after.cpu) cpu += ms - (before.cpu.get(id) ?? ms);
        const reading = {
          codec,
          height,
          fps,
          kbps,
          ...result,
          supported: true,
          cpuCores: cpu / result.elapsed,
        };
        if (mode !== "batch") {
          const { sizes: _, ...aggregate } = reading;
          evidence.push(aggregate);
        }
        console.log(
          key,
          result.sizes.reduce((a, b) => a + b, 0),
          result.input,
          result.sizes.length,
          result.delivered,
          result.missingFrames ?? result.missingSamples,
          result.duplicateChunks,
          result.duplicateFrames,
          result.inputsWithoutChunk,
          result.chunksWithoutOutput,
          result.matched,
          result.startupInputs,
          result.warmMatches,
          ...[
            result.firstOutputMs,
            result.warmEncodeP95,
            result.warmDecodeP95,
            result.warmP95,
            result.tailP95,
            result.late,
            result.lateInputs,
            result.elapsed,
            cpu,
            after.rss,
            result.encodePeak,
            result.decodePeak,
            result.waits,
          ].map((n) => (n === null ? "-" : round(n))),
          assess(reading),
        );
      }
    }
  for (const link of [96, 105, 2000, 5000])
    console.log(
      "advice",
      link,
      JSON.stringify(
        recommend(evidence, {
          link,
          native: null,
          minHeight: 360,
          minFps: 15,
          maxHeight: 1080,
          videoSlots: 1,
          allow16: true,
          allowAV1: false,
          upgradeReady: true,
          cpuCores: 1,
        }),
      ),
    );
  const settled = [];
  console.log("warm MiB", round((await resources()).rss));
  if (sizes.has(180))
    for (let i = 0; i < 10; i++) {
      const smoke = await view<Awaited<ReturnType<typeof sample>>>(
        `${source}("vp8",320,180,10,150)`,
      );
      assert.ok(
        "sizes" in smoke && smoke.closed && smoke.delivered === smoke.input && !smoke.missingFrames,
      );
      settled.push(round((await resources()).rss));
    }
  const minute = [];
  for (let i = 0; i < 6; i++) {
    await new Promise((done) => setTimeout(done, 10000));
    minute.push(round((await resources()).rss));
  }
  console.log("60 s RSS", minute);
  assert.equal(await view(storage), 0);
  assert.equal(await view("globalThis.attempts"), 0);
  assert.equal(requests, 0);
  console.log(JSON.stringify({ peak: round(peak), settled, requests, attempts: 0, storage: 0 }));
  if ([0, 180, 360, 720].every((h) => sizes.has(h))) {
    for (const fixed of [false, true]) {
      const rows = [17, 41, 73].flatMap((seed) =>
        (["send", "receive"] as const).flatMap((side) =>
          ([100, 500] as const).map((ms) => replay(seed, side, ms, sizes, fixed)),
        ),
      );
      const sum = (
        metric:
          | "heard"
          | "omitted"
          | "lost"
          | "blocked"
          | "starved"
          | "spill"
          | "belowFloor"
          | "narrowerPossible"
          | "otherDenial",
      ) => rows.reduce((n, r) => n + r[metric], 0);
      assert.ok(rows.every((r) => r.restored === 8 && r.remaining === 0 && r.recovery <= 2000));
      console.log(
        "chunk replay",
        JSON.stringify({
          fixed,
          heard: sum("heard"),
          omitted: sum("omitted"),
          belowFloor: sum("belowFloor"),
          narrowerPossible: sum("narrowerPossible"),
          otherDenial: sum("otherDenial"),
          lost: sum("lost"),
          blocked: sum("blocked"),
          starved: sum("starved"),
          spill: sum("spill"),
          peak: Math.max(...rows.map((r) => r.peak)),
          recoveryMs: Math.max(...rows.map((r) => r.recovery)),
        }),
      );
    }
  } else console.log("Chunk replay unavailable");
}
