import assert from "node:assert/strict";
import test from "node:test";
import { assess, type Evidence, recommend } from "../apps/web/src/media/codec.ts";
import { measureCodec } from "./browser/codec-metrics.ts";

const stamp = (pts: number, at: number) => ({ pts, at });
const vp8: Evidence = {
  codec: "vp8",
  height: 720,
  kbps: 1200,
  fps: 24,
  supported: true,
  submitted: 48,
  decodedFrames: 48,
  missingFrames: 0,
  duplicateChunks: 0,
  duplicateFrames: 0,
  inputsWithoutChunk: 0,
  chunksWithoutOutput: 0,
  unmatchedChunks: 0,
  unmatchedFrames: 0,
  drained: true,
  closed: true,
  peak: 2,
  firstOutputMs: 120,
  mode: "paced",
  warmP95: 25,
  warmMatches: 45,
  late: 1,
  lateInputs: 0,
  cpuCores: 0.5,
};
const opus: Evidence = {
  ...vp8,
  codec: "opus",
  height: 0,
  kbps: 24,
  fps: 50,
  submitted: 100,
  decodedFrames: 101,
  missingSamples: 0,
  overlapSamples: 0,
  warmP95: 22,
  warmMatches: 99,
  cpuCores: 0.08,
};
const vp9 = { ...vp8, codec: "vp09.00.40.08", cpuCores: 0.6 };
const av1 = { ...vp8, codec: "av01.0.08M.08" };
const budget = {
  link: 3000,
  native: 2600,
  minHeight: 360,
  minFps: 15,
  maxHeight: 720,
  videoSlots: 1,
  allow16: true,
  allowAV1: false,
  cpuCores: 1,
  upgradeReady: true,
};

test("timestamp joins survive reorder, missing encoder output, decoder loss and a compensating duplicate", () => {
  const m = measureCodec(
    [stamp(0, 1), stamp(100, 6), stamp(200, 8), stamp(300, 10)],
    [stamp(0, 2), stamp(300, 12), stamp(200, 13)],
    [stamp(0, 4), stamp(200, 16), stamp(200, 19), stamp(400, 20)],
    30,
    false,
    0,
  );
  assert.deepEqual([m.submitted, m.encodedChunks, m.decodedFrames, m.matched], [4, 3, 4, 2]);
  assert.equal(m.inputsWithoutChunk, 1);
  assert.equal(m.chunksWithoutOutput, 1);
  assert.equal(m.unmatchedFrames, 1);
  assert.equal(m.duplicateFrames, 1);
  assert.equal(m.missingFrames, 2);
  assert.equal(m.warmEncodeP95, 5);
  assert.equal(m.warmDecodeP95, 3);
  assert.equal(m.warmP95, 8);
  assert.throws(() => measureCodec([stamp(0, 1), stamp(0, 2)], [], [], 30, false, 0));
});
test("startup cohorts stay out of warm and last two seconds of extended timing", () => {
  const m = measureCodec(
    [stamp(0, 1), stamp(100, 2), stamp(6_000_000, 2000)],
    [stamp(0, 920), stamp(0, 925), stamp(100, 940), stamp(6_000_000, 2012)],
    [stamp(0, 970), stamp(100, 980), stamp(6_000_000, 2041)],
    25,
    false,
    0,
  );
  assert.equal(m.duplicateChunks, 1);
  assert.equal(m.startupInputs, 2);
  assert.equal(m.firstOutputMs, 970);
  assert.equal(m.warmMatches, 1);
  assert.equal(m.warmP95, 41);
  assert.equal(m.tailP95, 41);
  assert.equal(m.late, 1);
});
test("Opus trims and padding are accounted by coverage, never totals or callback position", () => {
  const frame = (pts: number, at: number, samples: number) => ({ pts, at, samples });
  const inputs = [stamp(0, 1), stamp(20000, 20)];
  const chunks = [stamp(0, 2), stamp(20000, 22), stamp(40000, 40)];
  const a = measureCodec(
    inputs,
    chunks,
    [frame(0, 4, 648), frame(13500, 24, 960), frame(33500, 41, 960)],
    50,
    true,
    0,
  );
  assert.deepEqual(
    [a.missingSamples, a.paddingSamples, a.overlapSamples, a.matched],
    [0, 648, 0, 2],
  );
  assert.equal(a.warmDecodeP95, null);
  assert.equal(a.warmP95, 21);
  const gap = measureCodec(
    inputs,
    chunks,
    [frame(0, 3, 960), frame(0, 23, 960), frame(40000, 41, 960)],
    50,
    true,
    0,
  );
  assert.deepEqual([gap.missingSamples, gap.overlapSamples, gap.paddingSamples], [960, 960, 960]);
});

test("Opus packet PTS require a declared pre-skip and uninterrupted grid before alignment", () => {
  const inputs = [stamp(0, 1), stamp(20000, 20)];
  const chunks = [stamp(0, 2), stamp(20000, 22), stamp(40000, 40)];
  const packets = chunks.map((c, i) => ({ ...c, at: c.at + 1, samples: i ? 960 : 648 }));
  function run(skip: number, frames = packets) {
    return measureCodec(inputs, chunks, frames, 50, true, 0, skip);
  }
  const match = run(312);
  assert.deepEqual(
    [match.rawTimelineGap, match.alignedSamples, match.missingSamples, match.paddingSamples],
    [312, 312, 0, 648],
  );
  assert.equal(run(0).missingSamples, 312);
  assert.equal(run(311).missingSamples, 312);
  assert.equal(run(312, packets.slice(0, 2)).missingSamples, 312);
  assert.equal(
    run(
      312,
      packets.map((p, i) => ({ ...p, pts: i === 1 ? 20100 : p.pts })),
    ).alignedSamples,
    0,
  );
});
test("owner's short physical observations flag incomplete runs without treating aggregate counts as timed qualification", () => {
  const h264 = "avc1.42E028";
  // Browser labels are fixture provenance only. Leave unavailable counts unknown.
  for (const [browser, outputs] of [
    ["iPad Chrome", 53],
    ["iPad Safari", 51],
  ] as const) {
    const prior = {
      codec: h264,
      height: 1080,
      kbps: 2500,
      fps: 30,
      supported: true,
      submitted: 60,
      decodedFrames: outputs,
    };
    assert.equal(assess(prior), "incomplete", browser);
    assert.equal(recommend([opus, prior], { ...budget, maxHeight: 1080 }).mode, "audio-only");
  }
  for (const [codec, height, count] of [
    [h264, 1080, 60],
    ["vp8", 1080, 60],
    [vp9.codec, 1080, 60],
    [h264, 720, 48],
    [vp9.codec, 720, 48],
    ["vp8", 360, 30],
    [vp9.codec, 360, 30],
    [h264, 360, 30],
  ] as const)
    assert.equal(
      assess({
        codec,
        height,
        kbps: height === 1080 ? 2500 : height === 720 ? 1200 : 400,
        fps: count / 2,
        supported: true,
        submitted: count,
        decodedFrames: count,
      }),
      "retest",
    );
  assert.equal(assess({ ...av1, supported: false }), "unavailable");
  assert.equal(assess({ ...vp8, firstOutputMs: 1001 }), "slow-start");
  assert.equal(assess({ ...vp8, mode: "batch" }), "pace-first");
});
test("selection reserves audio and filters unconfirmed, optional and expensive configurations", () => {
  const low = { ...opus, kbps: 16 };
  assert.equal(recommend([vp8], budget).mode, "control-only");
  assert.equal(recommend([opus, low], { ...budget, link: 96 }).mode, "control-only");
  assert.equal(recommend([opus, low], { ...budget, link: 105 }).audio?.kbps, 16);
  assert.equal(
    recommend([opus, low], { ...budget, link: 105, allow16: false }).mode,
    "control-only",
  );
  for (const b of [
    { videoSlots: 0 },
    { cpuCores: 0.55 },
    { maxHeight: 360 },
    { minFps: 30 },
    { link: 200 },
    { native: 1000 },
  ]) {
    assert.equal(recommend([opus, vp8], { ...budget, ...b }).mode, "audio-only");
  }
  assert.equal(recommend([opus, av1], budget).mode, "audio-only");
  assert.equal(recommend([opus, av1], { ...budget, allowAV1: true }).video?.codec, av1.codec);
  assert.equal(recommend([opus, vp9, vp8], budget).video?.codec, vp8.codec);
});
test("fresh evidence can replace a failed trial, with no forced renegotiation or permanent exclusion", () => {
  const holding = { ...budget, upgradeReady: false, currentVideo: vp9.codec };
  assert.equal(recommend([opus, vp9, vp8], holding).change, false);
  for (const bad of [
    { closed: false },
    { drained: false },
    { peak: 8 },
    { missingFrames: 1 },
    { late: 3 },
    { lateInputs: 1 },
    { warmP95: 42 },
    { warmMatches: 0 },
    { cpuCores: NaN },
    { supported: false },
    { duplicateChunks: 1 },
    { mode: "extended" as const, tailP95: 60, submitted: 192, decodedFrames: 192 },
  ]) {
    const trial = { ...vp9, ...bad };
    const switchPlan = recommend([opus, vp9, trial, vp8], holding);
    assert.equal(switchPlan.video?.codec, "vp8");
    assert.equal(switchPlan.change, true);
    assert.equal(recommend([opus, trial, vp8, vp9], holding).video?.codec, vp9.codec);
  }
});
