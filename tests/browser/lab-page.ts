import { layers } from "../../apps/web/src/media/adaptive.ts";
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
const results: Record<string, string | number | boolean>[] = [];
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
const api = () =>
  codec.value === "opus"
    ? typeof AudioEncoder !== "undefined" &&
      typeof AudioDecoder !== "undefined" &&
      typeof AudioData !== "undefined"
    : typeof VideoEncoder !== "undefined" &&
      typeof VideoDecoder !== "undefined" &&
      typeof VideoFrame !== "undefined";
function conceal() {
  node("review").hidden = true;
  report.value = "";
}
function refresh() {
  const locked = !!pending || hidden || !supported || stressed();
  for (const id of ["timing", "trace"]) button(id).disabled = locked;
  button("run").disabled = locked || !isSecureContext || !api();
  button("stop").disabled = !pending;
  codec.disabled = !!pending;
  level.disabled = !!pending || codec.value === "opus";
  button("export").disabled = button("clear").disabled = !!pending;
  node("support").textContent = !supported
    ? "Lifecycle controls unavailable in this browser."
    : stressed()
      ? "Checks paused. Let the device recover before reassessing."
      : !isSecureContext
        ? "No secure context. Codec checks unavailable here. Timing and traces remain local."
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
type Task = "run" | "timing" | "trace";
async function perform(task: Task, signal: AbortSignal) {
  if (task === "timing") {
    const data = await timing(signal);
    return {
      data,
      message: `120 display ticks. Mean ${data.meanMs} ms, longest ${data.maxMs} ms.`,
    };
  }
  if (task === "trace") {
    let starved = 0,
      withheld = 0,
      recoverMs = 0;
    for (const side of ["send", "receive"] as const)
      for (const seed of [17, 41, 73]) {
        await new Promise((done) => setTimeout(done, 0));
        signal.throwIfAborted();
        const r = replay(seed, side, 100);
        starved += r.starved;
        withheld += r.omitted;
        recoverMs = Math.max(recoverMs, r.recovery);
      }
    return {
      data: { starved, withheld, recoverMs },
      message: `Modeled markers · ${starved} starved, ${withheld} withheld. No network traffic.`,
    };
  }
  const audio = codec.value === "opus";
  const { width, height, fps, kbps } = audio
    ? { width: 0, height: 0, fps: 50, kbps: 24 }
    : (layers[Number(level.value)] ?? layers[0]);
  const name = codec.value;
  const result = await sample(name, width, height, fps, kbps, signal);
  const key = { codec: name, height };
  if (!result.sizes)
    return {
      data: { ...key, unavailable: result.status },
      message: "Configuration unavailable. Try another codec or a lower resolution.",
    };
  if (!result.closed) throw Error("cleanup");
  const bytes = result.sizes.reduce((sum, b) => sum + b, 0);
  const missing = audio
    ? Math.max(0, result.input * 960 - result.samples)
    : Math.max(0, result.input - result.delivered);
  return {
    data: {
      ...key,
      bytes,
      ...(audio ? { missingSamples: missing } : { missingFrames: missing }),
      inputs: result.input,
      outputs: result.delivered,
      elapsedMs: round(result.elapsed),
      encodeMs: round(result.encodeMs),
      decodeMs: round(result.decodeMs),
      maxMs: round(result.maxMs),
      peak: result.peak,
      closed: true,
    },
    message: `${name} · ${result.input} inputs, ${result.delivered} outputs, ${bytes} bytes. Codecs closed.${missing ? " Incomplete output." : ""}`,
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
  try {
    const { data, message } = await Promise.race([perform(task, controller.signal), interrupted]);
    const age = Date.now() - began;
    if (controller.signal.aborted || age < 0 || age >= 20000 || hidden) throw Error("interrupted");
    results.push({ task, ...data });
    status.textContent = message;
  } catch {
    const stopped = controller.signal.aborted || hidden || Date.now() - began >= 20000;
    results.push({
      task,
      ...(task === "run" ? { codec: codec.value } : {}),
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
for (const id of ["run", "trace", "timing"] as const) button(id).onclick = () => void start(id);
button("stop").onclick = () => pending?.abort();
codec.onchange = refresh;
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
      version: 1,
      backgrounds,
      returns,
      rotations,
      observation: pressure.value,
      ...(!isSecureContext || !api()
        ? {
            unavailable: isSecureContext ? "api-missing" : "insecure-context",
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
};
layout();
refresh();
status.textContent = "Ready for a local check.";
