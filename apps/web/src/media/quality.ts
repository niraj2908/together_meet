// Deterministic ceilings only. No device, transport, timer or authority side effects.
export const wire = (kbps: number) => Math.max(0, kbps * 0.8 - 16);
// Decimal kbit/s. 20 ms Opus packets, 100-byte headers, 15% repair
// margin. Keep integer milli-kbit units through the wire comparison.
export const wireCost = (speech: number, voices: number, video: number) =>
  (speech + voices * 40) * 1150 + video * 1265;

export function fits(
  link: number | null,
  native: number | null,
  speech: number,
  voices: number,
  video: number,
  reserve = 16,
) {
  return (
    (link === null ||
      (Number.isFinite(link) && wireCost(speech, voices, video) <= link * 800 - reserve * 1000)) &&
    (native === null || (Number.isFinite(native) && speech + video <= native * 0.8))
  );
}
export function fitsSpeech(link: number, native: number, sources: number, voice: 16 | 24) {
  return (
    Number.isInteger(sources) &&
    sources > 0 &&
    sources <= 4 &&
    Number.isFinite(native) &&
    Number.isFinite(link) &&
    fits(link, native, sources * voice, sources, 0)
  );
}

// One step buys one focus rung or one additional encoding/tile rung.
export type Sample = {
  loss: number;
  jitter: number;
  concealed: number;
  drops: number;
  gap: number;
  audioFits: boolean;
  ceiling: number;
  cpuLimited: boolean;
  risingQueue: boolean;
  rtt: number;
  delivered: boolean;
};
export function strained(s: Omit<Sample, "audioFits" | "ceiling">) {
  return (
    s.loss > 3 || s.jitter > 40 || s.drops > 8 || s.cpuLimited || (s.rtt > 350 && s.risingQueue)
  );
}
export function healthy(s: Omit<Sample, "audioFits" | "ceiling">) {
  return !strained(s) && s.loss < 1 && s.jitter < 25 && s.concealed < 1 && s.drops < 3;
}
export class Direction {
  private reducedAt: number | null = null;
  get reduceWork() {
    return this.reducedAt !== null;
  }
  private healthy = 0;
  private strained = 0;
  private lastChange = 0;
  private missing = 0;
  private last = -1;
  private rung = 0;
  private enabled = false;
  private lastVote = -1;
  get level() {
    return this.rung;
  }
  get settled() {
    return this.healthy >= 10;
  }
  limit(now: number, max: number) {
    if (this.rung > max) this.change(max, now);
  }
  enable() {
    this.enabled = true;
  }
  stop() {
    this.enabled = false;
    return this.change(0, this.last);
  }
  private change(target: number, now: number) {
    this.healthy = this.strained = this.missing = 0;
    this.lastChange = now;
    this.rung = target;
    return this.rung;
  }
  step(now: number, s: Sample | null) {
    if (!this.enabled) return 0;
    if (!Number.isSafeInteger(now) || now < 0 || now < this.last) return this.stop();
    if (s && (!s.audioFits || s.loss > 8 || s.concealed > 5 || s.gap >= 300)) {
      this.reducedAt = now;
      this.last = now;
      return this.change(0, now);
    }
    if (s && (!Number.isSafeInteger(s.ceiling) || s.ceiling < 0)) return this.stop();
    if (s) this.limit(now, s.ceiling);
    const pressure = !!s && strained(s);
    if (pressure) {
      this.reducedAt = now;
      this.healthy = 0;
    }
    if (this.last >= 0 && now - this.last < 2000) return this.rung;
    const stale = this.last >= 0 && now - this.last > 6000;
    if (this.last >= 0 && now - this.last >= 4000) this.strained = this.healthy = 0;
    this.last = now;
    if (stale) return this.change(0, now);
    if (
      !s ||
      ![s.loss, s.jitter, s.concealed, s.drops, s.gap, s.rtt].every(
        (n) => Number.isFinite(n) && n >= 0,
      )
    ) {
      this.healthy = this.strained = 0;
      return ++this.missing >= 3 || (this.lastVote >= 0 && now - this.lastVote >= 6000)
        ? this.change(0, now)
        : this.rung;
    }
    this.missing = 0;
    this.lastVote = now;
    const clear = healthy(s);
    this.strained = pressure ? this.strained + 1 : 0;
    this.healthy = clear ? this.healthy + 1 : 0;
    if (this.strained >= 2 && now - this.lastChange >= 4000)
      return this.change(Math.max(0, this.rung - 1), now);
    if (
      this.reducedAt !== null &&
      this.healthy >= 10 &&
      s.delivered &&
      now - this.reducedAt >= 20000
    )
      this.reducedAt = null;
    if (
      this.healthy >= 10 &&
      now - this.lastChange >= 20000 &&
      s.delivered &&
      this.rung < s.ceiling
    )
      return this.change(this.rung + 1, now);
    return this.rung;
  }
}
