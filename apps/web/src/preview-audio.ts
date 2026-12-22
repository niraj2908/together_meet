// Keep input and output graphs separate. Only the synthetic oscillator has a sink.
export type RoutedAudio = AudioContext & { setSinkId?: (id: string) => Promise<void> };

function close(context: AudioContext) {
  if (context.state !== "closed") void context.close().catch(() => {});
}

export class InputMeter {
  private readonly context: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private analyser?: AnalyserNode;
  private clock: ReturnType<typeof setInterval> | undefined;
  private active = true;

  constructor(context: AudioContext) {
    this.context = context;
  }

  async start(stream: MediaStream, report: (value: number) => void) {
    const ctx = this.context;
    this.source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    this.analyser = analyser;
    analyser.fftSize = 1024;
    this.source.connect(analyser);
    // Intentionally leave the analyser output disconnected.
    await ctx.resume();
    if (!this.active) return;
    const data = new Float32Array(analyser.fftSize);
    this.clock = setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      let power = 0;
      for (const sample of data) power += sample * sample;
      // Map -60 dB through 0 dB to the native meter. Do not keep a sample history.
      report(Math.max(0, Math.min(1, 1 + Math.log10(power / data.length) / 6)));
    }, 100);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    clearInterval(this.clock);
    this.source?.disconnect();
    this.analyser?.disconnect();
    close(this.context);
  }
}

export class TestTone {
  private readonly context: RoutedAudio;
  private oscillator?: OscillatorNode;
  private gain?: GainNode;
  private output?: MediaStreamAudioDestinationNode;
  private player?: HTMLAudioElement;
  private active = true;

  constructor(context: RoutedAudio) {
    this.context = context;
  }

  async start(sink: string, done: () => void) {
    const ctx = this.context;
    // Resume from the explicit test gesture, even if output selection is asynchronous.
    const resumed = ctx.resume();
    let route: Promise<void> | undefined;
    if (sink) {
      if (ctx.setSinkId) route = ctx.setSinkId(sink);
      else {
        const player = new Audio();
        this.player = player;
        this.output = ctx.createMediaStreamDestination();
        player.srcObject = this.output.stream;
        route = player.setSinkId(sink);
      }
    }
    await Promise.all([resumed, route]);
    if (!this.active) return;
    if (this.player) await this.player.play();
    if (!this.active) return;
    const gain = ctx.createGain();
    this.gain = gain;
    const tone = ctx.createOscillator();
    this.oscillator = tone;
    const now = ctx.currentTime;
    tone.type = "sine";
    tone.frequency.setValueAtTime(440, now);
    tone.frequency.setValueAtTime(554, now + 0.75);
    for (const t of [now, now + 0.75]) {
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.035, t + 0.04);
      gain.gain.linearRampToValueAtTime(0, t + 0.7);
    }
    tone.connect(gain);
    gain.connect(this.output ?? ctx.destination);
    tone.onended = done;
    tone.start();
    tone.stop(now + 1.5);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    if (this.oscillator) {
      this.oscillator.onended = null;
      this.oscillator.disconnect();
    }
    this.gain?.disconnect();
    if (this.player) {
      this.player.pause();
      this.player.srcObject = null;
    }
    for (const track of this.output?.stream.getTracks() ?? []) track.stop();
    close(this.context);
  }
}
