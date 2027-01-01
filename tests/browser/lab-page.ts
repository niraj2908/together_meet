import { layers } from "../../apps/web/src/media/adaptive.ts";
import { assess } from "../../apps/web/src/media/codec.ts";
import { replay } from "../media/trace.ts";
import { sample } from "./codec-sample.ts";

// Only coarse observations and aggregates. No user agent, hardware inventory,
// wall times, media data, exception text or per-frame timestamps in the export.
const node = <T extends HTMLElement = HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw Error("lab template mismatch");
  return el as T;
};
const status = node("status"),
  codec = node<HTMLSelectElement>("codec"),
  level = node<HTMLSelectElement>("level"),
  pressure = node<HTMLSelectElement>("pressure"),
  report = node<HTMLTextAreaElement>("report");
const button = (id: string) => node<HTMLButtonElement>(id);
const round = (n: number) => Math.round(n * 10) / 10;
const results: Record<string, string | number | boolean | null>[] = [];
const mode = node<HTMLSelectElement>("mode");
let pending: AbortController | null = null;
let backgrounds = 0,
  returns = 0,
  rotations = 0;
let landscape = innerWidth > innerHeight;
let hidden = document.hidden;
const supported =
  typeof AbortController !== "undefined" &&
  typeof AbortSignal !== "undefined" &&
  "throwIfAborted" in AbortSignal.prototype;
const stressed = () => !["unknown", "normal"].includes(pressure.value);
const secure = globalThis.isSecureContext === true;
const api = (name = codec.value) =>
  name === "opus"
    ? typeof AudioEncoder !== "undefined" &&
      typeof AudioDecoder !== "undefined" &&
      typeof AudioEncoder.isConfigSupported === "function" &&
      typeof AudioDecoder.isConfigSupported === "function" &&
      typeof AudioData !== "undefined"
    : typeof VideoEncoder !== "undefined" &&
      typeof VideoDecoder !== "undefined" &&
      typeof VideoEncoder.isConfigSupported === "function" &&
      typeof VideoDecoder.isConfigSupported === "function" &&
      typeof VideoFrame !== "undefined";
const copyHint = node("copy-help").textContent;
function conceal() {
  node("review").hidden = true;
  button("copy").disabled = true;
  node("copy-help").textContent = copyHint;
  report.value = "";
}
function refresh() {
  const locked = !!pending || hidden || !supported || stressed();
  const audio = secure && api("opus"),
    video = secure && api("vp8");
  node("context").textContent = secure
    ? "Secure context detected"
    : "Insecure context · codec tests blocked";
  node("capabilities").textContent = secure
    ? `WebCodecs APIs · Audio ${audio ? "available" : "missing"} · Video ${video ? "available" : "missing"}. Each format needs a separate check.`
    : "Codec support is unknown. Reopen the lab over trusted HTTPS. Never bypass a certificate warning.";
  for (const id of ["timing", "trace"]) button(id).disabled = locked;
  button("run").disabled = locked || !secure || !api();
  button("suite").disabled = locked || !(audio || video);
  button("stop").disabled = !pending;
  codec.disabled = !!pending;
  level.disabled = !!pending || codec.value === "opus";
  mode.disabled = !!pending || !secure;
  const overBudget = mode.value === "extended" && codec.value !== "opus" && level.value === "3";
  if (overBudget) button("run").disabled = true;
  button("export").disabled = button("clear").disabled = !!pending;
  node("support").textContent = !supported
    ? "Lifecycle controls unavailable in this browser."
    : stressed()
      ? "Checks paused. Let the device recover before reassessing."
      : !secure
        ? "Frame timing and offline traces are still available."
        : overBudget && !pending
          ? "For an 8-second paced check, select 720p or lower."
          : pending
            ? "One check at a time. Stop to change settings."
            : api()
              ? "Run one configuration at a time. Start with audio or 180p."
              : "Selected codec API unavailable. Try another format or run the trace.";
}
function layout() {
  const next = innerWidth > innerHeight;
  if (landscape !== next) {
    rotations++;
    landscape = next;
    conceal();
  }
  node("layout").textContent =
    `${landscape ? "Landscape" : "Portrait"} · ${rotations} layout changes · ${returns} returns`;
}
function visibility(value: boolean) {
  if (value === hidden) return;
  hidden = value;
  if (hidden) {
    backgrounds++;
    pending?.abort();
    conceal();
  } else {
    returns++;
    status.textContent = "Back in the lab. Start a new check when ready.";
  }
  refresh();
  layout();
}
window.addEventListener("resize", layout);
document.addEventListener("visibilitychange", () => visibility(document.hidden));
window.addEventListener("pagehide", () => visibility(true));
window.addEventListener("pageshow", () => visibility(document.hidden));
document.addEventListener("freeze", () => visibility(true));
document.addEventListener("resume", () => visibility(document.hidden));
function timing(signal: AbortSignal) {
  return new Promise<{ frames: number; meanMs: number; maxMs: number; over50: number }>(
    (resolve, reject) => {
      let id = 0,
        first = 0,
        previous = 0,
        frames = 0,
        max = 0,
        over50 = 0;
      const abort = () => {
        cancelAnimationFrame(id);
        reject(Error("stopped"));
      };
      const frame = (t: number) => {
        if (signal.aborted) return;
        if (frames === 0) first = t;
        else {
          max = Math.max(max, t - previous);
          if (t - previous > 50) over50++;
        }
        previous = t;
        if (++frames < 120) {
          id = requestAnimationFrame(frame);
          return;
        }
        signal.removeEventListener("abort", abort);
        resolve({ frames, meanMs: round((t - first) / (frames - 1)), maxMs: round(max), over50 });
      };
      signal.addEventListener("abort", abort, { once: true });
      id = requestAnimationFrame(frame);
    },
  );
}
type Task = "run" | "suite" | "timing" | "trace";
async function perform(task: Task, signal: AbortSignal, name: string) {
  if (task === "timing") {
    const data = await timing(signal);
    return {
      data,
      message: `120 display ticks. Mean ${data.meanMs} ms, longest ${data.maxMs} ms.`,
    };
  }
  if (task === "trace") {
    let starved = 0,
      belowFloor = 0,
      narrowerPossible = 0,
      otherDenial = 0,
      lost = 0,
      blocked = 0,
      withheld = 0,
      recoverMs = 0;
    for (const side of ["send", "receive"] as const)
      for (const seed of [17, 41, 73]) {
        await new Promise((done) => setTimeout(done, 0));
        signal.throwIfAborted();
        const r = replay(seed, side, 100);
        starved += r.starved;
        belowFloor += r.belowFloor;
        narrowerPossible += r.narrowerPossible;
        otherDenial += r.otherDenial;
        blocked += r.blocked;
        lost += r.lost;
        withheld += r.omitted;
        recoverMs = Math.max(recoverMs, r.recovery);
      }
    return {
      data: {
        starved,
        withheld,
        belowFloor,
        narrowerPossible,
        otherDenial,
        lost,
        blocked,
        recoverMs,
      },
      message: `Modeled speech · ${belowFloor} below minimum capacity, ${starved} starved, ${lost} lost, ${blocked} blocked by outages.`,
    };
  }
  const audio = name === "opus";
  const { width, height, fps, kbps } = audio
    ? { width: 0, height: 0, fps: 50, kbps: 24 }
    : (layers[task === "suite" ? 0 : Number(level.value)] ?? layers[0]);
  const runMode =
    task === "suite"
      ? "batch"
      : mode.value === "extended"
        ? "extended"
        : mode.value === "paced"
          ? "paced"
          : "batch";
  const key = { codec: name, height, fps, kbps, mode: runMode };
  if (!secure) throw Error("context");
  if (!api(name))
    return { data: { ...key, unavailable: "api-missing" }, message: "WebCodecs API unavailable." };
  const result = await sample(name, width, height, fps, kbps, signal, runMode);
  if (!("sizes" in result))
    return {
      data: { ...key, unavailable: result.status },
      message:
        result.status === "encoder-unsupported"
          ? "Encoder does not support this configuration."
          : result.status === "decoder-unsupported"
            ? "Decoder does not support this configuration."
            : "Configuration unavailable. Try another codec or a lower resolution.",
    };
  if (!result.closed) throw Error("cleanup");
  const assessment = assess({ ...result, codec: name, height, fps, kbps, supported: true });
  const bytes = result.sizes.reduce((sum, b) => sum + b, 0);
  const missing = result.missingFrames ?? result.missingSamples;
  const anomaly = !!(
    missing ||
    result.duplicateChunks ||
    result.duplicateFrames ||
    result.overlapSamples ||
    (!audio &&
      (result.inputsWithoutChunk ||
        result.chunksWithoutOutput ||
        result.unmatchedFrames ||
        result.unmatchedChunks))
  );
  const aggregate: Record<string, number | null> = {};
  for (const [label, value] of Object.entries(result)) {
    if (label === "elapsed" || label === "input" || label === "delivered") continue;
    if (typeof value === "number") aggregate[label] = round(value);
    else if (value === null) aggregate[label] = null;
  }
  return {
    pressure: anomaly || result.elapsed >= 6000 || result.peak >= 8,
    data: {
      ...key,
      ...aggregate,
      assessment,
      bytes,
      inputs: result.input,
      outputs: result.delivered,
      elapsedMs: round(result.elapsed),
      drained: result.drained,
      closed: true,
    },
    message: `${name} · ${result.submitted} inputs, ${result.encodedChunks} chunks, ${result.delivered} outputs. ${anomaly ? "Check incomplete or repeated output." : assessment === "pace-first" ? "Try paced input next." : assessment === "candidate" ? "Within the local trial budget." : assessment === "slow-start" ? "Slow startup. Retest separately." : "Check processing pressure and try a lower setting."}`,
  };
}
async function start(task: Task) {
  if (pending || button(task).disabled) return;
  const controller = new AbortController();
  pending = controller;
  const began = Date.now();
  const timeout = setTimeout(() => controller.abort(), 20000);
  // A platform support probe may never settle. A late result cannot open
  // codecs because sample checks this same signal after each probe.
  const interrupted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(Error("stopped")), { once: true });
  });
  conceal();
  refresh();
  button("stop").focus({ preventScroll: true });
  status.textContent = "Running locally…";
  const suite = task === "suite";
  const jobs = suite ? Array.from(codec.options, (o) => o.value).slice(0, 5) : [codec.value];
  let name = codec.value,
    unavailable = 0;
  function ensureActive() {
    const age = Date.now() - began;
    if (age < 0 || age >= 20000 || hidden || stressed()) controller.abort();
    controller.signal.throwIfAborted();
  }
  try {
    for (const [i, job] of jobs.entries()) {
      name = job;
      if (i) await Promise.race([new Promise((done) => setTimeout(done, 200)), interrupted]);
      ensureActive();
      if (suite) status.textContent = `Testing ${i + 1} of ${jobs.length} · ${name}`;
      const result = await Promise.race([perform(task, controller.signal, name), interrupted]);
      ensureActive();
      results.push({ task, ...result.data });
      if (results.length > 12) results.shift();
      if ("unavailable" in result.data && result.data.unavailable) unavailable++;
      status.textContent = result.message;
      if (suite && result.pressure) {
        status.textContent = `Suite stopped at ${name} after slow, queued or incomplete output. ${jobs.length - i - 1} checks untested. Let the device rest.`;
        return;
      }
    }
    if (suite)
      status.textContent = `Suite complete. ${jobs.length - unavailable} completed, ${unavailable} unavailable. Review the report for details.`;
  } catch {
    const stopped = controller.signal.aborted || hidden || Date.now() - began >= 20000;
    results.push({
      task,
      ...(task === "run" || suite ? { codec: name } : {}),
      outcome: stopped ? "stopped" : "failed",
    });
    status.textContent = stopped
      ? "Stopped. Restart explicitly when ready."
      : "Check failed. Lower the ceiling or use another format.";
  } finally {
    clearTimeout(timeout);
    if (results.length > 12) results.shift();
    pending = null;
    refresh();
    if (!hidden && !button(task).disabled && document.activeElement === document.body)
      button(task).focus({ preventScroll: true });
  }
}
for (const id of ["run", "suite", "trace", "timing"] as const)
  button(id).onclick = () => void start(id);
button("stop").onclick = () => pending?.abort();
codec.onchange = () => {
  conceal();
  refresh();
};
mode.onchange = level.onchange = () => {
  conceal();
  refresh();
};
pressure.onchange = () => {
  conceal();
  if (stressed()) {
    pending?.abort();
    status.textContent = "Pause testing until the device recovers.";
  } else {
    status.textContent = "Start explicitly when ready.";
  }
  refresh();
};
button("clear").onclick = () => {
  conceal();
  results.length = 0;
  backgrounds = rotations = returns = 0;
  layout();
  status.textContent = "Results cleared.";
};
button("export").onclick = () => {
  node("review").hidden = false;
  report.value = JSON.stringify(
    {
      version: 4,
      secureContext: secure,
      ...(secure ? { audioAPI: api("opus"), videoAPI: api("vp8") } : {}),
      backgrounds,
      returns,
      rotations,
      observation: pressure.value,
      ...(!secure || !api()
        ? {
            unavailable: secure ? "api-missing" : "insecure-context",
            selected: codec.value,
          }
        : {}),
      results,
    },
    null,
    2,
  );
  report.focus();
  report.select();
  button("copy").disabled = !secure || !navigator.clipboard?.writeText;
  node("copy-help").textContent = button("copy").disabled
    ? "Automatic copy unavailable. Select the summary and copy manually."
    : copyHint;
};
button("copy").onclick = async () => {
  const text = report.value;
  if (!text || button("copy").disabled) return;
  button("copy").disabled = true;
  try {
    await navigator.clipboard.writeText(text);
    if (report.value === text) node("copy-help").textContent = "Summary copied.";
  } catch {
    if (report.value === text) {
      report.focus();
      report.select();
      node("copy-help").textContent = "Clipboard unavailable. Copy the selected text manually.";
    }
  } finally {
    if (report.value === text) button("copy").disabled = false;
  }
};
layout();
refresh();
status.textContent = "Ready for a local check.";
