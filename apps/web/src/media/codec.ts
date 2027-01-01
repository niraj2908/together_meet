import { fits } from "./quality.ts";

// Evidence is ephemeral and scoped to one exact configuration in the current
// environment. Legacy counts can reject a trial, never qualify a profile.
export type Evidence = {
  codec: string;
  height: number;
  fps: number;
  kbps: number;
  supported: boolean;
  submitted: number;
  decodedFrames: number;
  missingFrames?: number | null;
  missingSamples?: number | null;
  duplicateChunks?: number;
  duplicateFrames?: number;
  overlapSamples?: number | null;
  inputsWithoutChunk?: number;
  chunksWithoutOutput?: number;
  unmatchedChunks?: number;
  unmatchedFrames?: number;
  closed?: boolean;
  drained?: boolean;
  peak?: number;
  mode?: "batch" | "paced" | "extended";
  firstOutputMs?: number | null;
  warmP95?: number | null;
  tailP95?: number | null;
  warmMatches?: number;
  late?: number;
  lateInputs?: number;
  cpuCores?: number;
};
const formats = ["opus", "vp8", "avc1.42E028", "vp09.00.40.08", "av01.0.08M.08"];
const validTime = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;

export function assess(e: Evidence) {
  if (e.supported !== true || !formats.includes(e.codec)) return "unavailable";
  const audio = e.codec === "opus";
  if (
    !Number.isInteger(e.submitted) ||
    e.submitted <= 0 ||
    !Number.isInteger(e.decodedFrames) ||
    e.decodedFrames <= 0 ||
    (!audio && e.decodedFrames !== e.submitted) ||
    e.duplicateChunks ||
    e.duplicateFrames ||
    (audio
      ? e.missingSamples || e.overlapSamples
      : e.missingFrames ||
        e.inputsWithoutChunk ||
        e.chunksWithoutOutput ||
        e.unmatchedChunks ||
        e.unmatchedFrames)
  )
    return "incomplete";
  if (
    !e.closed ||
    !e.drained ||
    e.duplicateChunks !== 0 ||
    e.duplicateFrames !== 0 ||
    (audio
      ? e.missingSamples !== 0 || e.overlapSamples !== 0
      : [
          e.missingFrames,
          e.inputsWithoutChunk,
          e.chunksWithoutOutput,
          e.unmatchedChunks,
          e.unmatchedFrames,
        ].some((v) => v !== 0))
  )
    return "retest";
  if (!validTime(e.peak) || e.peak >= 8) return "pressure";
  if (!validTime(e.firstOutputMs)) return "retest";
  if (e.firstOutputMs > 1000) return "slow-start";
  if (e.mode !== "paced" && e.mode !== "extended") return "pace-first";
  if (
    !validTime(e.warmP95) ||
    !validTime(e.warmMatches) ||
    e.warmMatches < 10 ||
    e.warmMatches >= e.submitted ||
    !validTime(e.late) ||
    !validTime(e.lateInputs) ||
    !Number.isInteger(e.height) ||
    !Number.isInteger(e.kbps) ||
    e.kbps < 1 ||
    !Number.isInteger(e.fps) ||
    e.fps < 1 ||
    e.submitted !== e.fps * (e.mode === "extended" ? 8 : 2) ||
    (e.mode === "extended" && !validTime(e.tailP95))
  )
    return "retest";
  const deadline = audio ? 40 : 1000 / e.fps;
  if (
    e.warmP95 > deadline ||
    (e.tailP95 ?? 0) > deadline ||
    e.late > e.warmMatches * 0.05 ||
    e.lateInputs > 0
  )
    return "over-budget";
  return "candidate";
}

type Budget = {
  // Supply only consented, compatible candidates. Tier limits come from
  // one current directional plan, never inferred from a device label.
  link: number | null;
  native: number | null;
  maxHeight: number;
  minHeight: number;
  minFps: number;
  videoSlots: number;
  allowAV1: boolean;
  allow16: boolean;
  cpuCores?: number;
  currentVideo?: string;
  upgradeReady: boolean;
};
export function recommend(rows: readonly Evidence[], b: Budget) {
  // Keep the latest evidence per configuration, including failed retries.
  const latest = new Map<string, Evidence>();
  for (const e of rows.slice(-64)) latest.set(`${e.codec}/${e.height}/${e.fps}/${e.kbps}`, e);
  const usable = [...latest.values()].filter((e) => assess(e) === "candidate");
  const cpu = (e: Evidence) => (validTime(e.cpuCores) ? e.cpuCores : Infinity);
  const voice = usable
    .filter(
      (e) =>
        e.codec === "opus" &&
        e.fps === 50 &&
        e.height === 0 &&
        (e.kbps === 24 || (b.allow16 && e.kbps === 16)) &&
        fits(b.link, b.native, e.kbps, 1, 0) &&
        (b.cpuCores === undefined || (validTime(b.cpuCores) && cpu(e) <= b.cpuCores)),
    )
    .sort((l, r) => r.kbps - l.kbps)[0];
  if (!voice) return { mode: "control-only" as const };
  const audio = { codec: voice.codec, kbps: voice.kbps };
  const options = usable.filter(
    (e) =>
      e.codec !== "opus" &&
      (b.allowAV1 || e.codec !== "av01.0.08M.08") &&
      e.height >= b.minHeight &&
      e.height <= b.maxHeight &&
      e.height > 0 &&
      e.fps >= b.minFps &&
      e.fps <= 30 &&
      e.height <= 1080 &&
      e.kbps > 0 &&
      Number.isInteger(b.videoSlots) &&
      b.videoSlots > 0 &&
      (b.link !== null || b.native !== null) &&
      fits(b.link, b.native, voice.kbps, 1, e.kbps) &&
      (b.cpuCores === undefined || cpu(voice) + cpu(e) <= b.cpuCores),
  );
  options.sort(
    (l, r) =>
      r.height - l.height ||
      r.fps - l.fps ||
      (b.cpuCores === undefined ? 0 : cpu(l) - cpu(r)) ||
      (l.warmP95 ?? 0) - (r.warmP95 ?? 0) ||
      formats.indexOf(l.codec) - formats.indexOf(r.codec),
  );
  const selected =
    (!b.upgradeReady && b.currentVideo
      ? options.find((e) => e.codec === b.currentVideo)
      : undefined) ?? options[0];
  if (!selected) return { mode: "audio-only" as const, audio };
  const { codec, height, fps, kbps } = selected;
  return {
    mode: "video" as const,
    audio,
    video: { codec, height, fps, kbps },
    change: !!b.currentVideo && codec !== b.currentVideo,
  };
}
