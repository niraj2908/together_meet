import { Direction, fits, healthy, type Sample, strained, wireCost } from "./quality.ts";

export const layers = [
  { width: 320, height: 180, fps: 10, kbps: 150 },
  { width: 640, height: 360, fps: 15, kbps: 400 },
  { width: 1280, height: 720, fps: 24, kbps: 1200 },
  { width: 1920, height: 1080, fps: 30, kbps: 2500 },
] as const;
const limits = {
  voice: { top: 0, send: 0, receive: 0, thumb: 0 },
  saver: { top: 1, send: 1, receive: 1, thumb: 1 },
  balanced: { top: 3, send: 2, receive: 4, thumb: 1 },
  high: { top: 4, send: 3, receive: 9, thumb: 2 },
};
type Voice = {
  id: string;
  kbps: 16 | 24 | 32;
  selected?: boolean; // interpreter or explicit pin
  talking?: boolean;
  quietMs?: number;
  next?: boolean; // preselected floor, before speech
  allow16?: boolean; // only if a compatible lower Opus rate is already allowed
};
type Tile = {
  id: string;
  height: number;
  scale?: number;
  hiddenMs?: number;
  interpreter?: boolean;
  pinned?: boolean;
  shared?: boolean;
  activeMs?: number;
};
// Only current, authorized demands may enter. IDs are ephemeral local handles.
// For send, tiles are requested encodings of the same already enabled camera.
export type Demand = {
  mode: keyof typeof limits;
  voices: readonly Voice[];
  tiles: readonly Tile[];
  audioSlots: number;
  videoSlots: number;
  qualified: boolean;
  maxHeight: 180 | 360 | 720 | 1080;
  lowPower?: boolean;
  effectRequested?: boolean;
  effectHeadroom?: boolean;
  controlKbps?: number;
};
export type Feedback = Omit<Sample, "audioFits" | "ceiling"> & {
  at: number;
  link: number | null;
  native: number | null;
};
type Video = { id: string; layer: { width: number; height: number; fps: number; kbps: number } };
type Plan = {
  voices: string[];
  narrowVoices: string[];
  video: Video[];
  omitted: number;
  audioGap: boolean;
  limited: boolean;
  missing: boolean;
  effect: boolean;
  interpreterUnavailable: boolean;
  wireKbps: number;
};

function priority(v: Voice, previous: string[]) {
  if (v.selected) return 0;
  if (previous.includes(v.id) && (v.talking || (v.quietMs ?? 300) < 300)) return 1;
  return v.next ? 2 : v.talking ? 3 : 4;
}
function rank(t: Tile) {
  return t.interpreter ? 0 : t.pinned ? 1 : t.shared ? 2 : (t.activeMs ?? 0) >= 600 ? 3 : 4;
}
function size(t: Tile) {
  const target = t.height * Math.min(1.5, t.scale ?? 1);
  const match = layers.findIndex((l) => l.height >= target);
  return match < 0 ? layers.length : match + 1;
}
function valid(f: Feedback) {
  return (
    [f.rtt, f.gap, f.jitter].every((x) => Number.isFinite(x) && x >= 0) &&
    [f.loss, f.concealed, f.drops].every((x) => x >= 0 && x <= 100 && Number.isFinite(x)) &&
    [f.link, f.native].every((x) => x === null || (Number.isFinite(x) && x >= 0)) &&
    [f.cpuLimited, f.risingQueue, f.delivered].every((x) => typeof x === "boolean")
  );
}

// One instance per direction. The generation is an invalidation signal only.
// A plan cannot open a device, issue a grant, resume a stopped source or pace RTP.
export class Adaptive {
  private readonly side: "send" | "receive";
  private quality = new Direction();
  private generation = "";
  private clock = -1;
  private observed = -1;
  private estimateAt = -1;
  private estimate: number | null = null;
  private link: number | null = null;
  private native: number | null = null;
  private previous: string[] = [];
  private narrowUntil = new Map<string, number>();
  private focus = "";
  private changed = 0;
  private pressure = false;
  private lastHeight = 0;
  private lastRate = 0;
  private lastTiles = 0;
  constructor(side: "send" | "receive") {
    this.side = side;
  }
  enable(generation: string) {
    this.stop();
    this.generation = generation;
    this.quality.enable();
  }
  stop() {
    this.generation = this.focus = "";
    this.quality = new Direction();
    this.previous = [];
    this.narrowUntil.clear();
    this.link = this.native = this.estimate = null;
    this.clock = this.observed = this.estimateAt = -1;
    this.pressure = false;
    this.lastHeight = this.lastRate = this.lastTiles = 0;
  }
  decide(now: number, generation: string | null, d: Demand, report: Feedback | null): Plan | null {
    if (
      !this.generation ||
      generation !== this.generation ||
      !Number.isSafeInteger(now) ||
      now < 0 ||
      now < this.clock ||
      d.voices.length > 99 ||
      d.tiles.length > 99 ||
      !Object.hasOwn(limits, d.mode) ||
      ![d.audioSlots, d.videoSlots, d.controlKbps ?? 16].every(
        (x) => Number.isSafeInteger(x) && x >= 0,
      ) ||
      !layers.some((l) => l.height === d.maxHeight)
    ) {
      this.stop();
      return null;
    }
    this.clock = now;
    if (this.observed >= 0 && now - this.observed > 6000) {
      this.quality.limit(now, 0);
      // Preserve a known outage until new evidence arrives.
      this.estimate = null;
    }
    const fresh =
      report &&
      valid(report) &&
      Number.isSafeInteger(report.at) &&
      report.at >= 0 &&
      report.at <= now &&
      now - report.at <= 6000 &&
      report.at > this.observed
        ? report
        : null;
    if (fresh) {
      const next = fresh.native;
      if (this.observed >= 0 && fresh.at - this.observed > 6000) this.estimate = null;
      // Accept an urgent stop or tighter budget between votes. Only a full
      // interval can raise the smoothed estimate or count toward recovery.
      if (next === null || this.estimate === null) {
        this.estimate = next;
        this.estimateAt = fresh.at;
      } else if (fresh.at - this.estimateAt >= 2000) {
        this.estimate = 0.3 * next + 0.7 * this.estimate;
        this.estimateAt = fresh.at;
      } else this.estimate = Math.min(next, this.estimate);
      this.native = next === null ? null : Math.min(next, this.estimate ?? next);
      this.link = fresh.link;
      this.observed = fresh.at;
      this.pressure = strained(fresh);
    }
    const unknown = this.link === null && this.native === null;
    const mode = limits[d.mode];
    const send = this.side === "send";
    const reserve = Math.max(16, d.controlKbps ?? 16);
    const voices: string[] = [];
    const sorted = d.voices
      .slice()
      .sort((a, b) => priority(a, this.previous) - priority(b, this.previous));
    let speech = 0,
      audioFits = true;
    const affordable = (extra: number) =>
      fits(this.link, this.native, speech, voices.length, extra, reserve);
    const slots = Math.min(send || unknown ? 1 : 4, d.audioSlots);
    const sources = new Set<string>();
    const narrowVoices: string[] = [];
    let last: Voice | undefined;
    for (const v of sorted) {
      if (!v.id || sources.has(v.id) || ![16, 24, 32].includes(v.kbps)) continue;
      sources.add(v.id);
      if (voices.length >= slots || !audioFits) continue;
      let rate = v.kbps;
      const lowUntil = this.narrowUntil.get(v.id);
      const hold =
        rate !== 16 &&
        v.allow16 &&
        lowUntil !== undefined &&
        (now < lowUntil || !this.quality.settled || !fresh?.delivered || !healthy(fresh));
      const full = fits(this.link, this.native, speech + rate, voices.length + 1, 0, reserve);
      if (!full || hold) {
        if (
          !v.allow16 ||
          rate === 16 ||
          !fits(this.link, this.native, speech + 16, voices.length + 1, 0, reserve)
        ) {
          audioFits = false;
          continue;
        }
        rate = 16;
        if (!full) this.narrowUntil.set(v.id, now + 20_000);
        narrowVoices.push(v.id);
      }
      last = rate === v.kbps ? v : { ...v, kbps: rate };
      voices.push(v.id);
      speech += rate;
    }
    // Leave a transition slot free when nobody has requested it.
    if (
      voices.length >= 2 &&
      voices.length < sources.size &&
      last &&
      priority(last, this.previous) === 4
    ) {
      voices.pop();
      if (narrowVoices.at(-1) === last.id) narrowVoices.pop();
      speech -= last.kbps;
    }
    const audioGap =
      voices.length === 1 && this.previous.length > 0 && !this.previous.includes(voices[0] ?? "");
    this.previous = voices.slice();
    for (const id of this.narrowUntil.keys())
      if (!narrowVoices.includes(id)) this.narrowUntil.delete(id);
    const omitted = sources.size - voices.length;
    const limited = omitted > 0;
    const tiles = d.tiles
      .filter(
        (t) =>
          t.id &&
          t.height > 0 &&
          Number.isFinite(t.height) &&
          Number.isFinite(t.scale ?? 1) &&
          (t.scale ?? 1) > 0 &&
          (t.hiddenMs ?? 0) < 1000,
      )
      .sort((a, b) => rank(a) - rank(b));
    const current = tiles.findIndex((t) => t.id === this.focus);
    if (current > 0 && tiles[0] && rank(tiles[0]) >= 3 && now - this.changed < 3000) {
      const [prior] = tiles.splice(current, 1);
      if (prior) tiles.unshift(prior);
    }
    const top = tiles[0];
    if (this.focus !== top?.id) {
      this.focus = top?.id ?? "";
      this.changed = now;
    }
    const constrained = d.lowPower || this.pressure;
    const count = Math.min(
      mode[this.side],
      d.videoSlots,
      !d.qualified || constrained ? 1 : 9,
      tiles.length,
    );
    const cap = Math.min(
      mode.top,
      d.qualified ? 4 : 2,
      layers.findIndex((l) => l.height === d.maxHeight) + 1,
      d.lowPower ? 1 : 4,
      unknown ? Math.max(1, this.quality.level) : 4,
    );
    // Each entry is one additional affordable step. Keep the order reversible:
    // shed thumbnails before the selected focus, then drop the focus entirely.
    const steps: Video[] = [];
    const used = new Set<number>();
    let videoRate = 0;
    let held = 0;
    if (top && audioFits && (!d.voices.length || voices.length)) {
      for (let i = 0; i < count; i++) {
        const tile = tiles[i];
        if (!tile || steps.some((s) => s.id === tile.id)) continue;
        const ceiling = Math.min(cap, size(tile), i === 0 ? 4 : send ? Math.min(2, i) : mode.thumb);
        let cost = 0;
        for (let j = 0; j < ceiling; j++) {
          const layer = layers[j];
          if (!layer || !affordable(videoRate + layer.kbps - cost)) break;
          if (send && used.has(layer.height)) continue;
          videoRate += layer.kbps - cost;
          cost = layer.kbps;
          steps.push({ id: tile.id, layer });
          // A resize or a speaker change must not spend thumbnail steps on
          // an instant focus upgrade before another healthy window.
          if (
            held === steps.length - 1 &&
            i < this.lastTiles &&
            videoRate <= this.lastRate &&
            layer.height <= this.lastHeight
          )
            held = steps.length;
        }
        const active = steps.at(-1);
        if (!active) break;
        if (send) used.add(active.layer.height);
      }
    }
    // Unknown capacity permits at most one initial low-rung trial.
    const ceiling = unknown
      ? Math.min(steps.length, Math.max(1, this.quality.level))
      : steps.length;
    this.quality.limit(now, Math.min(held, ceiling));
    const level = this.quality.step(now, fresh ? { ...fresh, ceiling, audioFits } : null);
    const video: Video[] = [];
    for (const step of steps.slice(0, level)) {
      const previous = video.at(-1);
      if (previous?.id === step.id) video.pop();
      // Keep the full wire reservation. Fewer frames need not mean fewer bytes.
      video.push(
        this.quality.reduceWork && step.layer.fps > 15
          ? { ...step, layer: { ...step.layer, fps: 15 } }
          : step,
      );
    }
    const kbps = video.reduce((sum, x) => sum + x.layer.kbps, 0);
    this.lastHeight = video[0]?.layer.height ?? 0;
    this.lastTiles = video.length;
    this.lastRate = kbps;
    return {
      voices,
      narrowVoices,
      video,
      omitted,
      audioGap,
      limited,
      missing: !fresh,
      effect: Boolean(
        send &&
          d.effectRequested &&
          d.effectHeadroom &&
          mode.top >= 3 &&
          fresh &&
          this.quality.settled &&
          !constrained &&
          !this.quality.reduceWork &&
          !unknown &&
          video.length &&
          fresh.delivered,
      ),
      interpreterUnavailable: d.tiles.some(
        (t) => t.interpreter && !video.some((x) => x.id === t.id),
      ),
      wireKbps: wireCost(speech, voices.length, kbps) / 1000,
    };
  }
}
