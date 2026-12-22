import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LocalDevices,
  initialDevices,
  constraints,
  type DeviceAPIs,
  type Input,
} from "../apps/web/src/local-devices.ts";
import { InputMeter, TestTone } from "../apps/web/src/preview-audio.ts";

function track(kind: Input, id: string, info: MediaTrackSettings = {}) {
  const item = Object.assign(new EventTarget(), {
    kind,
    readyState: "live",
    muted: false,
    stops: 0,
    getSettings: () => ({ deviceId: id, ...info }),
    stop() {
      this.stops++;
      this.readyState = "ended";
    },
  });
  return { item, stream: { getTracks: () => [item] } as unknown as MediaStream };
}
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
function hardware() {
  const requests: MediaStreamConstraints[] = [];
  const results: Promise<MediaStream>[] = [];
  const list = [
    { kind: "videoinput", deviceId: "a" },
    { kind: "videoinput", deviceId: "b" },
    { kind: "audioinput", deviceId: "c" },
    { kind: "audioinput", deviceId: "d" },
  ];
  const devices = Object.assign(new EventTarget(), {
    getUserMedia(opts: MediaStreamConstraints) {
      requests.push(opts);
      const result = results.shift();
      if (!result) throw Error("unexpected capture");
      return result;
    },
    getSupportedConstraints: () => ({
      facingMode: true,
      noiseSuppression: true,
      echoCancellation: true,
    }),
    enumerateDevices: async () => list.slice(),
  });
  let state = initialDevices();
  const api: DeviceAPIs = {
    devices: devices as unknown as MediaDevices,
    compact: false,
    canRoute: false,
  };
  const create = () =>
    new LocalDevices(
      api,
      (value) => {
        state = value;
      },
      () => {},
    );
  return {
    api,
    devices,
    create,
    requests,
    results,
    list,
    get state() {
      return state;
    },
  };
}

test("opening or changing settings while off never captures, including device changes", async () => {
  const h = hardware();
  const preview = h.create();
  preview.quality("1080");
  preview.select("video", "a");
  h.devices.dispatchEvent(new Event("devicechange"));
  await turn();
  assert.equal(h.state.video.phase, "off");
  assert.equal(h.state.audio.phase, "off");
  assert.equal(h.requests.length, 0);
  preview.close();
  preview.close();
  await preview.enable("video");
  assert.equal(h.requests.length, 0);
});
test("quality and audio processing request only the selected input and supported preferences", () => {
  const small = constraints("video", "", "auto", true, { facingMode: true });
  assert.deepEqual(small, {
    audio: false,
    video: {
      width: { ideal: 640, max: 1920 },
      height: { ideal: 360, max: 1080 },
      frameRate: { ideal: 24, max: 30 },
      facingMode: { ideal: "user" },
    },
  });
  assert.deepEqual(
    constraints("audio", "c", "auto", false, { echoCancellation: true, autoGainControl: true }),
    {
      video: false,
      audio: {
        deviceId: { exact: "c" },
        autoGainControl: { ideal: true },
        echoCancellation: { ideal: true },
      },
    },
  );
});
test("fallback keeps the chosen camera and uses delivered settings, with a mirrored front preview", async () => {
  const h = hardware();
  const preview = h.create();
  const a = track("video", "a", { height: 720, width: 1280, facingMode: "user" });
  h.results.push(
    Promise.reject(new DOMException("private", "OverconstrainedError")),
    Promise.resolve(a.stream),
  );
  preview.select("video", "a");
  preview.quality("1080");
  await preview.enable("video");
  assert.deepEqual(h.requests[1], { audio: false, video: { deviceId: { exact: "a" } } });
  assert.equal(h.state.video.settings.height, 720);
  assert.equal(h.state.mirrored, true);
  preview.mirror();
  assert.equal(h.state.mirrored, false);
  assert.equal(preview.camera, a.stream);
  preview.close();
  assert.equal(a.item.stops, 1);
});
test("permission denial, busy, missing and unsupported hardware fail closed without probing other devices", async () => {
  const h = hardware();
  const preview = h.create();
  for (const [reason, error] of [
    ["NotAllowedError", /blocked/],
    ["NotFoundError", /unavailable/],
    ["NotReadableError", /busy/],
  ] as const) {
    h.results.push(Promise.reject(new DOMException("private details", reason)));
    await preview.enable("video");
    assert.equal(h.state.video.phase, "off");
    assert.match(h.state.video.error, error);
    assert.doesNotMatch(h.state.video.error, /private/);
  }
  assert.equal(h.requests.length, 3);
  preview.close();
  delete h.api.devices;
  const unsupported = h.create();
  await unsupported.enable("video");
  await unsupported.enable("audio");
  assert.match(h.state.video.error, /browser/);
  assert.match(h.state.audio.error, /browser/);
  assert.equal(h.requests.length, 3);
  unsupported.close();
});
test("switching releases before acquisition, rejects wrong device and never recaptures on loss", async () => {
  const h = hardware();
  const preview = h.create();
  const a = track("video", "a"),
    b = track("video", "b", { facingMode: "environment" });
  h.results.push(Promise.resolve(a.stream), Promise.resolve(b.stream));
  await preview.enable("video");
  preview.select("video", "b");
  assert.equal(a.item.stops, 1);
  await turn();
  assert.equal(preview.camera, b.stream);
  assert.equal(h.state.mirrored, false);
  a.item.dispatchEvent(new Event("ended"));
  assert.equal(preview.camera, b.stream);
  b.item.muted = true;
  b.item.dispatchEvent(new Event("mute"));
  assert.ok(h.state.video.muted);
  h.list.splice(1, 1);
  h.devices.dispatchEvent(new Event("devicechange"));
  await turn();
  assert.equal(b.item.stops, 1);
  assert.equal(preview.camera, null);
  assert.match(h.state.video.error, /disconnected/);
  h.devices.dispatchEvent(new Event("devicechange"));
  await turn();
  assert.equal(h.requests.length, 2);
  const wrong = track("video", "b");
  h.results.push(Promise.resolve(wrong.stream));
  preview.select("video", "a");
  await preview.enable("video");
  assert.equal(wrong.item.stops, 1);
  preview.close();
});
test("track-ended and out-of-budget streams are stopped with no automatic restart", async () => {
  const h = hardware(),
    preview = h.create();
  const a = track("video", "a"),
    b = track("video", "a", { width: 3840, height: 2160 });
  h.results.push(Promise.resolve(a.stream), Promise.resolve(b.stream));
  await preview.enable("video");
  a.item.dispatchEvent(new Event("ended"));
  assert.equal(h.state.video.phase, "off");
  assert.equal(a.item.stops, 1);
  await preview.enable("video");
  assert.equal(b.item.stops, 1);
  assert.equal(preview.camera, null);
  assert.equal(h.requests.length, 2);
  preview.close();
});
test("rapid toggles, cancelled prompts and remounts discard stale capture without duplicating it", async () => {
  const h = hardware(),
    preview = h.create();
  const pending = Promise.withResolvers<MediaStream>();
  const a = track("video", "a");
  h.results.push(pending.promise);
  const first = preview.enable("video");
  await preview.enable("video");
  preview.disable("video");
  await preview.enable("video");
  preview.close();
  const next = h.create();
  await next.enable("video");
  assert.equal(h.requests.length, 1);
  assert.match(h.state.video.error, /earlier/);
  pending.resolve(a.stream);
  await first;
  assert.equal(a.item.stops, 1);
  assert.equal(next.camera, null);
  const b = track("video", "b");
  h.results.push(Promise.resolve(b.stream));
  await next.enable("video");
  assert.equal(next.camera, b.stream);
  next.close();
  assert.equal(b.item.stops, 1);
});
test("a late constraint error after prompt timeout never initiates fallback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = hardware(),
    preview = h.create();
  const pending = Promise.withResolvers<MediaStream>();
  h.results.push(pending.promise);
  const first = preview.enable("video");
  t.mock.timers.tick(30000);
  assert.match(h.state.video.error, /timed out/);
  pending.reject(new DOMException("late", "OverconstrainedError"));
  await first;
  assert.equal(h.requests.length, 1);
  preview.close();
});

function graph() {
  const destinations: unknown[] = [];
  const gainValues: number[] = [];
  const edge = {
    connect: (to: unknown) => {
      destinations.push(to);
    },
    disconnect: () => {},
  };
  const source = { ...edge };
  const analyser = {
    ...edge,
    fftSize: 0,
    getFloatTimeDomainData: (data: Float32Array) => data.fill(0.25),
  };
  const oscillator = {
    ...edge,
    frequency: { setValueAtTime() {} },
    onended: null,
    start() {},
    stop() {},
  };
  const gain = {
    ...edge,
    gain: {
      setValueAtTime() {},
      linearRampToValueAtTime(v: number) {
        gainValues.push(v);
      },
    },
  };
  const ctx = {
    destination: {},
    currentTime: 0,
    closed: 0,
    async close() {
      ctx.closed++;
    },
    async resume() {},
    createMediaStreamSource: () => source,
    createAnalyser: () => analyser,
    createGain: () => gain,
    createOscillator: () => oscillator,
  };
  return { ctx, context: ctx as unknown as AudioContext, analyser, destinations, gainValues };
}
test("microphone connects only to the analyser, the timer and audio resources stop together", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const g = graph();
  const meter = new InputMeter(g.context);
  const values: number[] = [];
  await meter.start(track("audio", "c").stream, (x) => values.push(x));
  t.mock.timers.tick(100);
  assert.equal(values.length, 1);
  assert.ok((values[0] ?? 0) > 0);
  assert.deepEqual(g.destinations, [g.analyser]);
  meter.stop();
  meter.stop();
  t.mock.timers.tick(1000);
  assert.equal(values.length, 1);
  assert.equal(g.ctx.closed, 1);
});
test("microphone switching and independent camera disable preserve only the selected live input", async () => {
  const h = hardware();
  const first = graph(),
    second = graph();
  const contexts = [first.context, second.context];
  h.api.context = class {
    constructor() {
      Object.assign(this, contexts.shift());
    }
  } as unknown as typeof AudioContext;
  const preview = h.create();
  const a = track("audio", "c"),
    b = track("audio", "d"),
    v = track("video", "a");
  h.results.push(Promise.resolve(a.stream), Promise.resolve(v.stream), Promise.resolve(b.stream));
  await preview.enable("audio");
  await preview.enable("video");
  preview.select("audio", "d");
  assert.equal(first.ctx.closed, 1);
  assert.equal(a.item.stops, 1);
  await turn();
  assert.equal(h.state.audio.id, "d");
  preview.disable("video");
  assert.equal(h.state.audio.phase, "on");
  assert.equal(v.item.stops, 1);
  preview.close();
  assert.equal(second.ctx.closed, 1);
  assert.equal(b.item.stops, 1);
});
test("speaker test routes only a low-gain tone, cancellation during selection prevents playback", async () => {
  const g = graph();
  const tone = new TestTone(g.context);
  await tone.start("", () => {});
  assert.equal(g.destinations.at(-1), g.ctx.destination);
  assert.ok(Math.max(...g.gainValues) <= 0.035 && g.gainValues.at(-1) === 0);
  tone.stop();
  tone.stop();
  assert.equal(g.ctx.closed, 1);
  const pending = Promise.withResolvers<void>();
  const other = graph();
  const delayed = new TestTone(Object.assign(other.context, { setSinkId: () => pending.promise }));
  const result = delayed.start("selected", () => {});
  delayed.stop();
  pending.resolve();
  await result;
  assert.equal(other.destinations.length, 0);
  assert.equal(other.ctx.closed, 1);
});
