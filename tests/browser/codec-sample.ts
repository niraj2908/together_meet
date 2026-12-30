// Shared by the standalone offline lab and the Chrome pipe. Keep self-contained.
// No MediaStream, device, playback, transport, storage or encoded output export.
export async function sample(
  codec: string,
  width: number,
  height: number,
  fps: number,
  kbps: number,
  signal?: AbortSignal,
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
  const input = audio ? 100 : fps * 2;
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
  const begin: number[] = [],
    compressed: number[] = [],
    sizes: number[] = [];
  let frames = 0,
    samples = 0,
    delivered = 0,
    encodeMs = 0,
    decodeMs = 0,
    maxMs = 0,
    peak = 0;
  let failure = "";
  const error = (e: DOMException) => {
    failure = e.name;
  };
  const encoded = (bytes: number) => {
    const index = sizes.length;
    if (index >= input + 2 || !bytes) failure = "invalid chunk";
    const t = performance.now();
    compressed.push(t);
    sizes.push(bytes);
    encodeMs += t - (begin[Math.min(index, input - 1)] ?? t);
  };
  const decoded = (frame: VideoFrame | AudioData) => {
    try {
      if ("numberOfFrames" in frame) {
        if (frame.sampleRate !== 48000 || frame.numberOfChannels !== 1) failure = "audio format";
        samples += frame.numberOfFrames;
      } else if (frame.displayWidth !== width || frame.displayHeight !== height)
        failure = "video size";
      const t = performance.now();
      decodeMs += t - (compressed[frames] ?? t);
      maxMs = Math.max(maxMs, t - (begin[Math.min(frames, input - 1)] ?? t));
      frames++;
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
            if (meta?.decoderConfig) decoder.configure(meta.decoderConfig);
            encoded(chunk.byteLength);
            decoder.decode(chunk);
          },
        })
      : new VideoEncoder({
          error,
          output(chunk, meta) {
            if (!(decoder instanceof VideoDecoder) || decoder.state === "closed" || signal?.aborted)
              return;
            if (meta?.decoderConfig) decoder.configure(meta.decoderConfig);
            encoded(chunk.byteLength);
            decoder.decode(chunk);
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
    for (let i = 0; i < input; i++) {
      signal?.throwIfAborted();
      if (failure) throw Error(failure);
      // Let the decoder drain. Flushing Opus mid-stream repeatedly pads the tail.
      const waitStart = performance.now();
      while ((audio && i - frames >= 4) || decoder.decodeQueueSize >= 4) {
        signal?.throwIfAborted();
        if (failure || performance.now() - waitStart > 1500)
          throw Error(failure || "drain timeout");
        await new Promise((done) => setTimeout(done, 1));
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
          begin.push(performance.now());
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
          begin.push(performance.now());
          (encoder as VideoEncoder).encode(frame, { keyFrame: i % fps === 0 });
        } finally {
          frame.close();
        }
      }
      peak = Math.max(peak, encoder.encodeQueueSize, decoder.decodeQueueSize);
      if ((!audio && i % 4 === 3) || i === input - 1) {
        await encoder.flush();
        if (decoder.decodeQueueSize > 8) throw Error("decode budget");
        peak = Math.max(peak, decoder.decodeQueueSize);
      }
    }
    await decoder.flush();
    delivered = frames;
    if (failure || !delivered || peak > 8 || encoder.encodeQueueSize || decoder.decodeQueueSize)
      throw Error(failure || "drain");
  } finally {
    signal?.removeEventListener("abort", close);
    close();
  }
  return {
    status: "ok",
    input,
    sizes,
    delivered,
    samples,
    peak,
    elapsed: performance.now() - started,
    encodeMs: encodeMs / sizes.length,
    decodeMs: decodeMs / delivered,
    maxMs,
    closed: encoder.state === "closed" && decoder.state === "closed",
  };
}
