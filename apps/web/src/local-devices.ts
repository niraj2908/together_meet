import { InputMeter, TestTone, type RoutedAudio } from "./preview-audio.ts";

export type Input = "video" | "audio";
export type Quality = "auto" | "360" | "720" | "1080";
export type DeviceAPIs = {
  devices?: MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
  context?: new () => RoutedAudio;
  canRoute: boolean;
  compact: boolean;
};

export function browserAPIs(): DeviceAPIs {
  const apis: DeviceAPIs = { canRoute: false, compact: window.innerWidth < 768 };
  if (!window.isSecureContext) return apis;
  try {
    if (navigator.mediaDevices) apis.devices = navigator.mediaDevices;
  } catch {
    // Restricted browsing contexts can reject even access to the property.
  }
  if (typeof AudioContext === "function") {
    apis.context = AudioContext;
    apis.canRoute =
      "setSinkId" in AudioContext.prototype ||
      typeof HTMLMediaElement.prototype.setSinkId === "function";
  }
  return apis;
}

type InputState = {
  phase: "off" | "requesting" | "on";
  id: string;
  error: string;
  muted: boolean;
  settings: MediaTrackSettings;
};
function off(id = "", error = ""): InputState {
  return { phase: "off", id, error, muted: false, settings: {} };
}
export function initialDevices() {
  return {
    video: off(),
    audio: off(),
    quality: "auto" as Quality,
    mirrored: false,
    choices: [] as MediaDeviceInfo[],
    listError: false,
    sink: "",
    testing: false,
    choosing: false,
    speakerMessage: "",
  };
}
type State = ReturnType<typeof initialDevices>;
type Resource = {
  stream?: MediaStream;
  meter?: InputMeter;
  detach?: () => void;
  timer?: ReturnType<typeof setTimeout>;
};

function failure(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Access blocked. Allow access in your browser and system settings, then try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "Device unavailable. Connect a device or choose another input.";
    case "NotReadableError":
    case "AbortError":
      return "Device busy or unavailable. Close other apps using it and try again.";
    default:
      return "Couldn’t start this input. Check your device and try again.";
  }
}

export function constraints(
  kind: Input,
  id: string,
  quality: Quality,
  compact: boolean,
  support: MediaTrackSupportedConstraints,
  relaxed = false,
): MediaStreamConstraints {
  const input: MediaTrackConstraints = id ? { deviceId: { exact: id } } : {};
  if (kind === "audio") {
    if (!relaxed) {
      for (const feature of ["echoCancellation", "noiseSuppression", "autoGainControl"] as const) {
        if (support[feature]) input[feature] = { ideal: true };
      }
    }
    return { audio: input, video: false };
  }
  const height = quality === "auto" ? (compact ? 360 : 720) : Number(quality);
  if (!relaxed) {
    input.width = { ideal: Math.round((height * 16) / 9), max: 1920 };
    input.height = { ideal: height, max: 1080 };
    input.frameRate = { ideal: 24, max: 30 };
    if (!id && support.facingMode) input.facingMode = { ideal: "user" };
  }
  return { audio: false, video: input };
}

// There is no portable way to dismiss an OS permission sheet. Limit outstanding
// prompts even across dialog remounts. An obsolete resolution only stops its tracks.
const prompts = new WeakMap<MediaDevices, Set<Input>>();
const lost = "Device disconnected. Choose an input and turn it on again.";
const kinds = ["video", "audio"] as const;
function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}
export class LocalDevices {
  private readonly api: DeviceAPIs;
  private readonly notify: (state: State) => void;
  private readonly level: (value: number) => void;
  private readonly inputs: Partial<Record<Input, Resource>> = {};
  private state = initialDevices();
  private listVersion = 0;
  private closed = false;
  private tone: TestTone | null = null;
  private toneTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(api: DeviceAPIs, notify: (state: State) => void, level: (value: number) => void) {
    this.api = api;
    this.notify = notify;
    this.level = level;
    api.devices?.addEventListener?.("devicechange", this.changed);
    void this.enumerate();
  }
  private update(patch: Partial<State>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    this.notify(this.state);
  }
  private changed = () => {
    this.stopTone();
    void this.enumerate();
  };
  private async enumerate() {
    const devices = this.api.devices;
    if (!devices?.enumerateDevices || this.closed) return;
    const version = ++this.listVersion;
    try {
      const available = await devices.enumerateDevices();
      if (this.closed || this.listVersion !== version) return;
      const choices = available.filter((item) => item.deviceId);
      for (const kind of kinds) {
        const id = this.state[kind].id;
        if (id && !choices.some((item) => item.kind === `${kind}input` && item.deviceId === id)) {
          this.release(kind);
          this.update({ [kind]: off("", lost) });
        }
      }
      if (
        this.state.sink &&
        !choices.some((item) => item.kind === "audiooutput" && item.deviceId === this.state.sink)
      ) {
        this.stopTone("Output unavailable. Check the system speaker.");
        this.update({ sink: "" });
      }
      this.update({ choices, listError: false });
    } catch {
      if (version === this.listVersion) this.update({ listError: true });
    }
  }
  private release(kind: Input) {
    const entry = this.inputs[kind];
    if (!entry) return;
    delete this.inputs[kind];
    clearTimeout(entry.timer);
    entry.detach?.();
    if (entry.stream) stopStream(entry.stream);
    entry.meter?.stop();
    if (kind === "audio") this.level(0);
  }
  disable(kind: Input, error = "") {
    const state = this.state[kind];
    this.release(kind);
    this.update({ [kind]: off(state.id, error) });
  }
  select(kind: Input, id: string) {
    if (this.closed || this.state[kind].phase === "requesting") return;
    const on = this.state[kind].phase === "on";
    this.release(kind);
    this.update({ [kind]: off(id) });
    if (on) void this.enable(kind);
  }
  quality(value: Quality) {
    if (this.closed || this.state.video.phase === "requesting") return;
    this.update({ quality: value });
    if (this.state.video.phase === "on") this.select("video", this.state.video.id);
  }
  mirror() {
    this.update({ mirrored: !this.state.mirrored });
  }
  get camera() {
    return this.inputs.video?.stream ?? null;
  }

  async enable(kind: Input) {
    if (this.closed || this.inputs[kind]) return;
    const { devices, compact, context: Context } = this.api;
    if (!devices?.getUserMedia || (kind === "audio" && !Context)) {
      this.disable(kind, "This browser can’t preview this input. You can still join.");
      return;
    }
    const busy = prompts.get(devices) ?? new Set<Input>();
    if (busy.has(kind)) {
      this.disable(kind, "Resolve the earlier browser permission prompt before retrying.");
      return;
    }
    prompts.set(devices, busy);
    busy.add(kind);
    const resource: Resource = {};
    this.inputs[kind] = resource;
    const valid = () => !this.closed && this.inputs[kind] === resource;
    const id = this.state[kind].id;
    this.update({ [kind]: { ...off(id), phase: "requesting" } });
    resource.timer = setTimeout(() => {
      if (valid())
        this.disable(kind, "Request timed out. Dismiss the browser prompt before retrying.");
    }, 30000);
    try {
      const support = devices.getSupportedConstraints?.() ?? {};
      const request = (relaxed: boolean) =>
        devices.getUserMedia(constraints(kind, id, this.state.quality, compact, support, relaxed));
      let stream: MediaStream;
      try {
        stream = await request(false);
      } catch (error) {
        if (!valid() || !(error instanceof Error) || error.name !== "OverconstrainedError")
          throw error;
        stream = await request(true);
      }
      if (!valid()) {
        stopStream(stream);
        return;
      }
      resource.stream = stream;
      const tracks = stream.getTracks();
      const track = tracks[0];
      if (tracks.length !== 1 || !track || track.kind !== kind || track.readyState !== "live") {
        this.disable(kind, lost);
        return;
      }
      const settings = track.getSettings?.() ?? {};
      if (id && settings.deviceId && id !== settings.deviceId) {
        this.disable(kind, lost);
        return;
      }
      if (kind === "video" && ((settings.width ?? 0) > 1920 || (settings.height ?? 0) > 1080)) {
        this.disable(kind, "The camera returned a size above 1080p. Choose another setting.");
        return;
      }
      const ended = () => {
        if (valid()) this.disable(kind, lost);
      };
      const muted = () => {
        if (valid()) this.update({ [kind]: { ...this.state[kind], muted: track.muted } });
      };
      track.addEventListener("ended", ended);
      track.addEventListener("mute", muted);
      track.addEventListener("unmute", muted);
      resource.detach = () => {
        track.removeEventListener("ended", ended);
        track.removeEventListener("mute", muted);
        track.removeEventListener("unmute", muted);
      };
      if (kind === "audio" && Context) {
        resource.meter = new InputMeter(new Context());
        await resource.meter.start(stream, this.level);
        if (!valid()) return;
      }
      clearTimeout(resource.timer);
      this.update({
        [kind]: {
          phase: "on",
          muted: track.muted,
          id: settings.deviceId ?? id,
          settings,
          error: "",
        },
        ...(kind === "video" ? { mirrored: settings.facingMode === "user" } : {}),
      });
      void this.enumerate();
    } catch (error) {
      if (valid()) this.disable(kind, failure(error));
    } finally {
      busy.delete(kind);
    }
  }
  output(id: string) {
    this.stopTone();
    this.update({ sink: id });
  }
  async chooseOutput() {
    const devices = this.api.devices;
    if (!devices?.selectAudioOutput || this.closed || this.state.choosing) return;
    this.stopTone();
    this.update({ choosing: true });
    try {
      const device = await devices.selectAudioOutput();
      if (this.closed) return;
      this.update({
        sink: device.deviceId,
        choices: [
          ...this.state.choices.filter(
            (c) => c.deviceId !== device.deviceId || c.kind !== "audiooutput",
          ),
          device,
        ],
      });
    } catch {
      this.update({
        speakerMessage: "Output unchanged. Allow speaker selection or use system settings.",
      });
    } finally {
      this.update({ choosing: false });
    }
  }
  stopTone(message = "") {
    clearTimeout(this.toneTimer);
    this.tone?.stop();
    this.tone = null;
    this.update({ testing: false, speakerMessage: message });
  }
  async testTone() {
    const Context = this.api.context;
    if (this.closed || !Context || this.tone || this.state.choosing) return;
    let tone: TestTone | null = null;
    try {
      tone = new TestTone(new Context());
      this.tone = tone;
      this.update({ testing: true, speakerMessage: "" });
      this.toneTimer = setTimeout(() => this.stopTone("Speaker test timed out."), 5000);
      await tone.start(this.state.sink, () => {
        if (this.tone === tone) this.stopTone("Test finished.");
      });
    } catch {
      if (this.tone === tone)
        this.stopTone("Couldn’t play the tone. Check the selected speaker and try again.");
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.api.devices?.removeEventListener?.("devicechange", this.changed);
    for (const kind of kinds) this.release(kind);
    this.stopTone();
    this.state = initialDevices();
  }
}
