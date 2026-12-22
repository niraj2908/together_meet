import { useLayoutEffect, useRef, useState, useEffectEvent } from "react";
import { LocalDevices, browserAPIs, initialDevices, type Input } from "./local-devices.ts";
import { Icon } from "./account-ui.tsx";

const shapes = {
  video: "M4 5h9q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm11 5 6-4q1-.6 1 1v10q0 1.6-1 1l-6-4",
  audio: "M8 6a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-3 0h6",
  videoOff:
    "M2 2l20 20M6 6H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-2M10 5h3a2 2 0 0 1 2 2v3l6-4q1-.6 1 1v10l-2-1.3",
  audioOff:
    "M3 3l18 18M9 4a3.5 3.5 0 0 1 6.5 2v5M8.5 8.5V12A3.5 3.5 0 0 0 14 15M5 11v1a7 7 0 0 0 12 5M19 11v1q0 1-.3 2M12 19v3m-3 0h6",
  tune: "M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM18 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  speaker: "M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8m3-11q6 7 0 14",
  close: "M6 6l12 12M18 6 6 18",
  mirror: "M12 3v18M8 6 2 18h6ZM16 6l6 12h-6Z",
  stop: "M6 6h12v12H6Z",
};
function SymbolIcon({ name }: { name: keyof typeof shapes }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={shapes[name]} fill={name === "stop" ? "currentColor" : "none"} />
    </svg>
  );
}
const labels = { video: "Camera", audio: "Microphone", speaker: "Speaker" };
function trackSummary(settings: MediaTrackSettings) {
  if (!settings.width || !settings.height) return "Resolution unavailable";
  return (
    `${settings.width} × ${settings.height}` +
    (settings.frameRate ? ` · ${Math.round(settings.frameRate)} fps` : "")
  );
}
export default function DevicePreview({ close, avatar }: { close: () => void; avatar: string }) {
  const [expanded, setExpanded] = useState(false);
  const [apis] = useState(browserAPIs);
  const [state, setState] = useState(initialDevices);
  const modal = useRef<HTMLDialogElement>(null);
  const meter = useRef<HTMLMeterElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const owner = useRef<LocalDevices | null>(null);
  const dismiss = () => {
    owner.current?.close();
    close();
  };
  const exit = useEffectEvent(dismiss);
  useLayoutEffect(() => {
    const dialog = modal.current;
    const devices = new LocalDevices(apis, setState, (value) => {
      if (meter.current) meter.current.value = value;
    });
    owner.current = devices;
    dialog?.showModal();
    const hide = () => exit();
    const leave = () => {
      if (document.hidden) hide();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("popstate", hide);
    document.addEventListener("visibilitychange", leave);
    leave();
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("popstate", hide);
      document.removeEventListener("visibilitychange", leave);
      devices.close();
      owner.current = null;
      dialog?.close();
    };
  }, [apis]);
  const cameraOn = state.video.phase === "on" ? state.video.settings : null;
  useLayoutEffect(() => {
    const player = video.current;
    const session = owner.current;
    const stream = session?.camera;
    if (!player || !stream || !cameraOn) return;
    player.muted = true;
    player.srcObject = stream;
    void player.play().catch(() => {
      if (session.camera === stream && player.srcObject === stream)
        session.disable("video", "Preview couldn’t play. Try the camera again.");
    });
    return () => {
      player.pause();
      player.srcObject = null;
    };
  }, [cameraOn]);
  const capture = typeof apis.devices?.getUserMedia === "function";
  const toggle = (kind: Input) => {
    const { phase } = state[kind];
    const name = labels[kind];
    const disabled = !capture || (kind === "audio" && !apis.context);
    const waiting = phase === "requesting";
    const title = waiting
      ? `Cancel ${name.toLowerCase()} request`
      : `Turn ${name.toLowerCase()} ${phase === "on" ? "off" : "on"}`;
    return (
      <button
        type="button"
        className="inputSwitch"
        title={title}
        data-phase={phase}
        data-input={kind}
        aria-pressed={phase === "on"}
        aria-label={waiting ? title : name}
        disabled={disabled}
        onClick={() =>
          phase === "off" ? void owner.current?.enable(kind) : owner.current?.disable(kind)
        }
      >
        <SymbolIcon
          name={
            waiting
              ? "close"
              : phase === "off"
                ? kind === "video"
                  ? "videoOff"
                  : "audioOff"
                : kind
          }
        />
      </button>
    );
  };
  const select = (kind: Input | "speaker") => {
    const sink = kind === "speaker";
    const selected = sink ? state.sink : state[kind].id;
    const options = state.choices.filter(
      (item) =>
        item.kind === (sink ? "audiooutput" : `${kind}input`) && item.deviceId !== "default",
    );
    const index = options.findIndex((d) => d.deviceId === selected);
    const disabled = sink
      ? !apis.canRoute || state.choosing
      : !capture || state[kind].phase === "requesting";
    return (
      <label>
        {labels[kind]}
        <select
          autoComplete="off"
          disabled={disabled || !options.length}
          value={index}
          onChange={(event) => {
            const id = options[Number(event.currentTarget.value)]?.deviceId ?? "";
            if (sink) owner.current?.output(id);
            else owner.current?.select(kind, id);
          }}
        >
          <option value="-1">System default</option>
          {options.map((item, i) => (
            <option key={item.deviceId} value={i}>
              {item.label || `${labels[kind]} ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
    );
  };
  const details = (kind: Input) => {
    const input = state[kind];
    if (input.error) return input.error;
    if (input.muted) return "Input paused by the browser or system.";
    if (input.phase === "requesting")
      return "Waiting for permission. Press the control again to cancel.";
    return "";
  };
  const cameraStatus = details("video");
  const micStatus = details("audio");
  const sharedStatus = cameraStatus && cameraStatus === micStatus;
  const enhancements = [
    state.audio.settings.echoCancellation && "Echo cancellation",
    state.audio.settings.noiseSuppression && "Noise suppression",
    state.audio.settings.autoGainControl && "Auto gain",
  ].filter(Boolean);
  return (
    <dialog
      className="securityDialog devicePanel"
      ref={modal}
      aria-labelledby="preview-title"
      aria-describedby="preview-help"
      onCancel={dismiss}
    >
      <div className="deviceHeader">
        <div>
          <h2 id="preview-title">Device preview</h2>
          <p id="preview-help">
            <Icon name="shield" />
            Audio and video stay local.
          </p>
        </div>
        <button type="button" aria-label="Close device preview" onClick={dismiss}>
          <SymbolIcon name="close" />
        </button>
      </div>
      <div className="viewfinder">
        <video
          muted
          playsInline
          autoPlay
          disablePictureInPicture
          aria-label="Local camera preview"
          hidden={!cameraOn}
          data-mirror={state.mirrored}
          ref={video}
        />
        {!cameraOn && (
          <bdi className="previewAvatar" aria-hidden="true">
            {avatar}
          </bdi>
        )}
        <div className="previewSelf">
          You
          <meter
            aria-label="Microphone input level"
            hidden={state.audio.phase !== "on"}
            ref={meter}
            min={0}
            max={1}
            value={0}
          />
        </div>
        {cameraOn && (
          <button
            className="mirrorPreview"
            type="button"
            aria-label="Mirror preview"
            title="Mirror preview"
            aria-pressed={state.mirrored}
            onClick={() => owner.current?.mirror()}
          >
            <SymbolIcon name="mirror" />
          </button>
        )}
        <div className="inputSwitches">
          {toggle("audio")}
          {toggle("video")}
        </div>
      </div>
      <div className="deviceStatus" role="status">
        {!capture && (
          <p>Capture is unavailable here. Use a supported browser on loopback or HTTPS.</p>
        )}
        {!apis.context && <p>Audio checks need Web Audio support.</p>}
        {cameraStatus && (
          <p>
            <strong>{sharedStatus ? "Camera and microphone" : "Camera"}</strong> · {cameraStatus}
          </p>
        )}
        {micStatus && !sharedStatus && (
          <p>
            <strong>Microphone</strong> · {micStatus}
          </p>
        )}
      </div>

      <div className="deviceFooter">
        <button
          type="button"
          className="deviceSettings"
          aria-expanded={expanded}
          aria-controls="preview-settings"
          onClick={() => {
            if (expanded && state.testing) owner.current?.stopTone();
            setExpanded(!expanded);
          }}
        >
          <SymbolIcon name="tune" />
          Settings
          <Icon name="down" />
        </button>
        <button type="button" className="primary" onClick={dismiss}>
          Done
        </button>
      </div>
      <div id="preview-settings" className="deviceFields" hidden={!expanded}>
        {state.listError && <p role="status">Can’t list devices. Try the system defaults.</p>}
        <div>
          <div className="cameraOptions">
            {select("video")}
            <label>
              Quality
              <select
                autoComplete="off"
                value={state.quality}
                disabled={!capture || state.video.phase === "requesting"}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  if (value === "auto" || value === "360" || value === "720" || value === "1080")
                    owner.current?.quality(value);
                }}
              >
                <option value="auto">Auto</option>
                {[360, 720, 1080].map((h) => (
                  <option key={h} value={h}>
                    {h}p
                  </option>
                ))}
              </select>
            </label>
          </div>
          {cameraOn && <p className="processing resolution">{trackSummary(cameraOn)}</p>}
        </div>
        <div>
          {select("audio")}
          {enhancements.length > 0 && <p className="processing">{enhancements.join(" · ")}</p>}
        </div>
        <div>
          {apis.canRoute ? select("speaker") : <p>Speaker · System default</p>}
          <div className="speakerActions">
            <button
              type="button"
              disabled={!apis.context || state.choosing}
              className="textAction"
              onClick={() =>
                state.testing ? owner.current?.stopTone() : void owner.current?.testTone()
              }
            >
              <SymbolIcon name={state.testing ? "stop" : "speaker"} />
              {state.testing ? "Stop test" : "Test speaker"}
            </button>
            {apis.canRoute && apis.devices?.selectAudioOutput && (
              <button
                type="button"
                className="textAction"
                disabled={state.choosing}
                onClick={() => void owner.current?.chooseOutput()}
              >
                Choose output
              </button>
            )}
          </div>
          <p role="status" className="processing">
            {state.speakerMessage}
          </p>
        </div>
      </div>
    </dialog>
  );
}
