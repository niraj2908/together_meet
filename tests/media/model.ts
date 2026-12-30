// Development worksheet only. Never used for admission or claims about measured media.
export function cohort(rooms: 1 | 2 | 3) {
  const attendees = 100 * rooms;
  return {
    attendees,
    waitExcess: Math.max(0, attendees - 160),
    watches: attendees / 6,
    quietReads: attendees / 3,
    leases: attendees / 4,
    batched: attendees / 20,
    moderation: 5 * (1 + 2 * 100) * rooms,
    oneWake: (5 + 2 * 100) * rooms,
    stormWithResume: (attendees / 5) * 6,
  };
}

// Typical continuous layers. Decimal units. Provider rates must be supplied
// separately. Count each billed interface once, even on relayed calls.
export function typical(n: number) {
  if (!Number.isInteger(n) || n < 2 || n > 100) throw new RangeError("participants");
  const copies = 2 * (n - 1),
    video = 1200 + 150 * (Math.min(4, n - 1) - 1);
  const pi = 100 + (n * 1750) / 8,
    po = 50 * copies + (n * video) / 8;
  const input = (1.15 * (48 + n * 1750 + 0.8 * pi)) / 1000;
  const output = (1.15 * (24 * copies + n * video + 0.8 * po)) / 1000;
  const events = 1.15 * (pi + po);
  return {
    n,
    input,
    output,
    events,
    sfuGB: output * 0.3,
    relayGB: ((1.06 * Math.ceil(n / 5)) / n) * (input + output) * 0.3,
    mbPerMinute: (output * 60) / 8 / n,
  };
}

export const cells = {
  A: [12000, 25000],
  B: [3000, 5000],
  C: [320, 550],
  D: [64, 96],
  Eup: [180, 6000],
  Edown: [6000, 250],
  F: [2000, 3000],
} as const;
export const wire = (kbps: number) => Math.max(0, kbps * 0.8 - 16);
export function fitsSpeech(link: number, native: number, sources: number, voice: 16 | 24) {
  return (
    Number.isInteger(sources) &&
    sources > 0 &&
    sources <= 4 &&
    Number.isFinite(native) &&
    Number.isFinite(link) &&
    sources * voice <= native * 0.8 &&
    sources * (voice + 40) * 1150 <= link * 800 - 16000
  );
}

// Two-second samples. One instance per direction. A rung is a ceiling
// index into 0, 180, 360, 720, 1080. Inputs include total layer fit.
export type Sample = {
  loss: number;
  jitter: number;
  concealed: number;
  drops: number;
  gap: number;
  audioFits: boolean;
  ceiling: 0 | 1 | 2 | 3 | 4;
  cpuLimited: boolean;
  risingQueue: boolean;
  rtt: number;
  delivered: boolean;
};
export class Direction {
  private healthy = 0;
  private strained = 0;
  private lastChange = 0;
  private missing = 0;
  private last = -1;
  private rung = 0;
  private enabled = false;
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
    if (this.last >= 0 && now - this.last < 2000) return this.rung;
    const stale = this.last >= 0 && now - this.last > 6000;
    this.last = now;
    if (stale) return this.change(0, now);
    if (
      !s ||
      ![s.loss, s.jitter, s.concealed, s.drops, s.gap, s.rtt].every(
        (n) => Number.isFinite(n) && n >= 0,
      )
    ) {
      this.healthy = this.strained = 0;
      return ++this.missing >= 3 ? this.change(0, now) : this.rung;
    }
    this.missing = 0;
    if (!s.audioFits || s.loss > 8 || s.concealed > 5 || s.gap >= 300) return this.change(0, now);
    if (this.rung > s.ceiling) return this.change(s.ceiling, now);
    const pressure =
      s.loss > 3 || s.jitter > 40 || s.drops > 8 || s.cpuLimited || (s.rtt > 350 && s.risingQueue);
    const clear = !pressure && s.loss < 1 && s.jitter < 25 && s.concealed < 1 && s.drops < 3;
    this.strained = pressure ? this.strained + 1 : 0;
    this.healthy = clear ? this.healthy + 1 : 0;
    if (this.strained >= 2 && now - this.lastChange >= 4000)
      return this.change(Math.max(0, this.rung - 1), now);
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
