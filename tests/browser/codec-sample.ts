import { measureCodec, type Stamp } from "./codec-metrics.ts";

export type RunMode = "batch" | "paced" | "extended";
// Shared by the standalone offline lab and the Chrome pipe.
// No MediaStream, device, playback, transport, storage or encoded output export.
export async function sample(
  codec: string,
  width: number,
  height: number,
  fps: number,
  kbps: number,
  signal?: AbortSignal,
  mode: RunMode = "batch",
) {
  const audio = codec === "opus";
  const config = {
    codec,
    width,
    height,
    bitrate: kbps * 1000,
    framerate: fps,
    latencyMode: "realtime" as const,
  };
  const sound = { codec, sampleRate: 48000, numberOfChannels: 1, bitrate: kbps * 1000 };
  const input = fps * (mode === "extended" ? 8 : 2);
  if (
    !Number.isInteger(input) ||
    input <= 0 ||
    input > 400 ||
    (audio
      ? fps !== 50
      : fps > 30 || width > 1920 || height > 1080 || (mode === "extended" && height > 720))
  )
    throw Error("lab budget");
  const started = performance.now();
  if (
    audio
      ? typeof AudioEncoder === "undefined" ||
        typeof AudioDecoder === "undefined" ||
        typeof AudioData === "undefined"
      : typeof VideoEncoder === "undefined" ||
        typeof VideoDecoder === "undefined" ||
        typeof VideoFrame === "undefined"
  )
    return { status: "api-missing" };
  signal?.throwIfAborted();
  const support = audio
    ? await AudioEncoder.isConfigSupported(sound)
    : await VideoEncoder.isConfigSupported(config);
  signal?.throwIfAborted();
  if (!support.supported) return { status: "encoder-unsupported" };
  const decode = audio
    ? await AudioDecoder.isConfigSupported(sound)
    : await VideoDecoder.isConfigSupported({ codec, codedWidth: width, codedHeight: height });
  signal?.throwIfAborted();
  if (!decode.supported) return { status: "decoder-unsupported" };
  // A missing 2D OffscreenCanvas must not disable audio or usable DOM canvas.
  const canvas = document.createElement("canvas");
  canvas.width = width || 1;
  canvas.height = height || 1;
  const surface =
    !audio && typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(width, height) : null;
  const ctx = audio ? null : (surface?.getContext("2d") ?? canvas.getContext("2d"));
  if (!audio && !ctx) return { status: "canvas-unavailable" };
  const begin: Stamp[] = [],
    compressed: Stamp[] = [],
    outputs: Stamp[] = [],
    sizes: number[] = [];
  let samples = 0,
    encodePeak = 0,
    decodePeak = 0,
    waits = 0,
    waitMs = 0,
    lateInputs = 0,
    maxLagMs = 0;
  let failure = "";
  let preSkip = 0;
  const error = (e: DOMException) => {
    failure = e.name;
  };
  const encoded = (bytes: number, pts: number) => {
    if (sizes.length >= input + 2 || !bytes || decoder.decodeQueueSize >= 8) {
      failure = "chunk budget";
      return false;
    }
    compressed.push({ pts, at: performance.now() });
    sizes.push(bytes);
    return true;
  };
  const decoded = (frame: VideoFrame | AudioData) => {
    try {
      if ("numberOfFrames" in frame) {
        if (frame.sampleRate !== 48000 || frame.numberOfChannels !== 1) failure = "audio format";
        samples += frame.numberOfFrames;
      } else if (frame.displayWidth !== width || frame.displayHeight !== height)
        failure = "video size";
      if (outputs.length >= input + 2) failure = "output budget";
      else
        outputs.push({
          pts: frame.timestamp,
          at: performance.now(),
          ...("numberOfFrames" in frame ? { samples: frame.numberOfFrames } : {}),
        });
    } finally {
      frame.close();
    }
  };
  const decoder = audio
    ? new AudioDecoder({ output: decoded, error })
    : new VideoDecoder({ output: decoded, error });
  const createEncoder = () =>
    audio
      ? new AudioEncoder({
          error,
          output(chunk, meta) {
            if (!(decoder instanceof AudioDecoder) || decoder.state === "closed" || signal?.aborted)
              return;
            // RFC 7845 section 5.1. Read only the optional Opus identification
            // header, never the encoded audio. This fixture uses mono 48 kHz.
            const description = meta?.decoderConfig?.description;
            if (!compressed.length && description && description.byteLength >= 19) {
              const header = ArrayBuffer.isView(description)
                ? new DataView(description.buffer, description.byteOffset, description.byteLength)
                : new DataView(description);
              if (
                header.getUint32(0) === 0x4f707573 &&
                header.getUint32(4) === 0x48656164 &&
                header.getUint8(8) === 1 &&
                header.getUint8(9) === 1
              )
                preSkip = header.getUint16(10, true);
            }
            if (meta?.decoderConfig) decoder.configure(meta.decoderConfig);
            if (!encoded(chunk.byteLength, chunk.timestamp)) return;
            decoder.decode(chunk);
            decodePeak = Math.max(decodePeak, decoder.decodeQueueSize);
          },
        })
      : new VideoEncoder({
          error,
          output(chunk, meta) {
            if (!(decoder instanceof VideoDecoder) || decoder.state === "closed" || signal?.aborted)
              return;
            if (meta?.decoderConfig) decoder.configure(meta.decoderConfig);
            if (!encoded(chunk.byteLength, chunk.timestamp)) return;
            decoder.decode(chunk);
            decodePeak = Math.max(decodePeak, decoder.decodeQueueSize);
          },
        });
  const encoder = (() => {
    try {
      return createEncoder();
    } catch (e) {
      decoder.close();
      throw e;
    }
  })();
  const close = () => {
    if (encoder.state !== "closed") encoder.close();
    if (decoder.state !== "closed") decoder.close();
    if (surface) surface.width = surface.height = 1;
    canvas.width = canvas.height = 1;
  };
  signal?.addEventListener("abort", close, { once: true });
  const pcm = new Float32Array(960);
  try {
    if (audio) (encoder as AudioEncoder).configure(sound);
    else (encoder as VideoEncoder).configure(config);
    let epoch = performance.now();
    const period = 1000 / fps;
    for (let i = 0; i < input; i++) {
      if (mode !== "batch") {
        const delay = epoch + i * period - performance.now();
        if (delay > 0) await new Promise((done) => setTimeout(done, Math.ceil(delay)));
      }
      signal?.throwIfAborted();
      if (failure) throw Error(failure);
      // Let the decoder drain. Flushing Opus mid-stream repeatedly pads the tail.
      const waitStart = performance.now();
      let waited = false;
      while (
        (audio && i - outputs.length >= 4) ||
        encoder.encodeQueueSize >= 4 ||
        decoder.decodeQueueSize >= 4
      ) {
        waited = true;
        signal?.throwIfAborted();
        if (failure || performance.now() - waitStart > 1500)
          throw Error(failure || "drain timeout");
        await new Promise((done) => setTimeout(done, 1));
      }
      signal?.throwIfAborted();
      if (waited) {
        waits++;
        waitMs += performance.now() - waitStart;
      }
      if (mode !== "batch") {
        const lag = performance.now() - epoch - i * period;
        maxLagMs = Math.max(maxLagMs, lag);
        // Rebase after a missed slot. Never flood the encoder to catch up.
        if (lag >= period) {
          lateInputs++;
          epoch += lag;
        }
      }
      const timestamp = Math.round((i * 1e6) / fps);
      if (audio) {
        for (let j = 0; j < pcm.length; j++) {
          const t = i * 0.02 + j / 48000;
          pcm[j] =
            (0.15 + 0.07 * Math.cos(26 * t)) * Math.sin(2 * Math.PI * (180 * t + 60 * t * t));
        }
        const frame = new AudioData({
          ...sound,
          format: "f32",
          numberOfFrames: 960,
          data: pcm,
          timestamp,
        });
        try {
          begin.push({ pts: timestamp, at: performance.now() });
          (encoder as AudioEncoder).encode(frame);
        } finally {
          frame.close();
        }
      } else {
        if (!ctx) throw Error("canvas");
        ctx.fillStyle = "#234656";
        ctx.fillRect(0, 0, width, height);
        for (let j = 0; j < 32; j++) {
          ctx.fillStyle = `hsl(${j * 11} 48% 56%)`;
          ctx.fillRect(
            (width * ((j * 17 + i) % 101)) / 101,
            (height * ((j * 11 + 2 * i) % 103)) / 103,
            width / 8,
            height / 9,
          );
        }
        const frame = new VideoFrame(ctx.canvas, { timestamp });
        try {
          begin.push({ pts: timestamp, at: performance.now() });
          (encoder as VideoEncoder).encode(frame, { keyFrame: i % fps === 0 });
        } finally {
          frame.close();
        }
      }
      encodePeak = Math.max(encodePeak, encoder.encodeQueueSize);
      if ((mode === "batch" && !audio && i % 4 === 3) || i === input - 1) {
        await encoder.flush();
        if (decoder.decodeQueueSize > 8) throw Error("decode budget");
      }
    }
    if (decoder.state === "configured") await decoder.flush();
    if (
      failure ||
      encodePeak > 4 ||
      decodePeak > 8 ||
      encoder.encodeQueueSize ||
      decoder.decodeQueueSize
    )
      throw Error(failure || "drain");
  } finally {
    signal?.removeEventListener("abort", close);
    close();
  }
  const closed = encoder.state === "closed" && decoder.state === "closed";
  const elapsed = performance.now() - started;
  const metrics = measureCodec(begin, compressed, outputs, fps, audio, started, preSkip);
  return {
    status: "ok",
    input,
    sizes,
    delivered: outputs.length,
    samples,
    mode,
    elapsed,
    encodePeak,
    decodePeak,
    peak: Math.max(encodePeak, decodePeak),
    waits,
    waitMs,
    lateInputs,
    maxLagMs,
    drained: true,
    closed,
    ...metrics,
  };
}
