// Kept self-contained for the isolated browser pipe. Media time is in us,
// monotonic callback time is in ms. Never export the underlying timeline.
export type Stamp = { pts: number; at: number; samples?: number };
export function measureCodec(
  starts: Stamp[],
  chunks: Stamp[],
  frames: Stamp[],
  fps: number,
  audio: boolean,
  began: number,
  preSkip = 0,
) {
  const unique = (rows: Stamp[]) => {
    const map = new Map<number, number>();
    for (const { pts, at } of rows) {
      if (!Number.isSafeInteger(pts) || !Number.isFinite(at) || at < began) throw Error("clock");
      const key = audio ? Math.round((pts * 48) / 1000) : pts;
      if (!map.has(key)) map.set(key, at);
    }
    return map;
  };
  const submitted = unique(starts),
    encoded = unique(chunks),
    decoded = unique(frames);
  if (!submitted.size || submitted.size !== starts.length) throw Error("invalid input timing");
  const countMissing = (a: Map<number, number>, b: Map<number, number>) => {
    let total = 0;
    for (const pts of a.keys()) if (!b.has(pts)) total++;
    return total;
  };
  // A decoder can trim pre-skip or split audio. Cover the actual sample
  // intervals. A repeated block or out-of-range padding cannot fill a gap.
  const extent = starts.length * 960;
  // Some decoders trim the first Opus block but preserve original
  // packet timestamps. Normalize only a proved continuous packet grid.
  const align =
    audio &&
    preSkip > 0 &&
    preSkip < 960 &&
    frames.length === starts.length + 1 &&
    chunks.length === frames.length &&
    frames.every(
      (row, i) =>
        row.samples === (i === 0 ? 960 - preSkip : 960) &&
        Math.round((row.pts * 48) / 1000) === i * 960 &&
        encoded.has(i * 960),
    );
  const coverage = new Array<number>(audio ? starts.length : 0).fill(0);
  const blockEnd = new Map<number, number>();
  let cursor = 0,
    covered = 0,
    padding = 0,
    overlap = 0;
  if (audio)
    for (const frame of frames.slice().sort((a, b) => a.pts - b.pts)) {
      const samples = frame.samples;
      if (samples === undefined || !Number.isSafeInteger(samples) || samples < 1)
        throw Error("audio length");
      const grid = Math.round((frame.pts * 48) / 1000);
      const start = align && grid > 0 ? grid - preSkip : grid;
      const lo = Math.max(start, 0),
        hi = Math.min(extent, start + samples);
      const inside = Math.max(0, hi - lo),
        added = Math.max(0, hi - Math.max(cursor, lo));
      padding += samples - inside;
      overlap += inside - added;
      covered += added;
      // Associate a complete 960-sample input with the last callback needed
      // to cover it. Pre-skip may shift decoder PTS away from packet PTS.
      for (let i = Math.max(cursor, lo); i < hi; ) {
        const block = Math.floor(i / 960) * 960;
        const to = Math.min(block + 960, hi);
        coverage[block / 960] = (coverage[block / 960] ?? 0) + to - i;
        blockEnd.set(block, Math.max(blockEnd.get(block) ?? 0, frame.at));
        i = to;
      }
      cursor = Math.max(cursor, hi);
    }
  const warmEncode: number[] = [],
    warmDecode: number[] = [],
    warmEnd: number[] = [],
    tail: number[] = [];
  const first = frames[0]?.at ?? Infinity;
  const deadlineMs = audio ? 40 : 1000 / fps;
  let startupInputs = 0;
  let encodeSum = 0,
    encodedMatches = 0,
    decodedMatches = 0,
    decodeSum = 0,
    maxMs = 0,
    matched = 0,
    late = 0;
  for (const [pts, start] of submitted) {
    const warm = pts !== 0 && start >= first;
    if (!warm) startupInputs++;
    const chunk = encoded.get(pts),
      exact = decoded.get(pts);
    const end = audio ? (coverage[pts / 960] === 960 ? blockEnd.get(pts) : undefined) : exact;
    if (chunk !== undefined) {
      if (chunk < start) throw Error("encode order");
      encodeSum += chunk - start;
      encodedMatches++;
      if (warm) warmEncode.push(chunk - start);
      if (exact !== undefined) {
        if (exact < chunk) throw Error("decode order");
        decodedMatches++;
        decodeSum += exact - chunk;
        if (warm) warmDecode.push(exact - chunk);
      }
    }
    if (end === undefined) continue;
    if (end < start) throw Error("callback order");
    matched++;
    maxMs = Math.max(maxMs, end - start);
    if (!warm) continue;
    warmEnd.push(end - start);
    if (end - start > deadlineMs) late++;
    if (pts >= (audio ? 288000 : 6_000_000)) tail.push(end - start);
  }
  const p95 = (values: number[]) =>
    values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? null;
  const missingFrames = audio ? 0 : countMissing(submitted, decoded);
  return {
    submitted: starts.length,
    encodedChunks: chunks.length,
    decodedFrames: frames.length,
    duplicateChunks: chunks.length - encoded.size,
    duplicateFrames: frames.length - decoded.size,
    unmatchedChunks: countMissing(encoded, submitted),
    unmatchedFrames: countMissing(decoded, encoded),
    inputsWithoutChunk: countMissing(submitted, encoded),
    chunksWithoutOutput: countMissing(encoded, decoded),
    missingFrames: audio ? null : missingFrames,
    missingSamples: audio ? extent - covered : null,
    preSkip: audio ? preSkip : null,
    alignedSamples: audio ? (align ? preSkip : 0) : null,
    rawTimelineGap: audio ? (align ? preSkip : extent - covered) : null,
    paddingSamples: audio ? padding : null,
    overlapSamples: audio ? overlap : null,
    matched,
    startupInputs,
    deadlineMs,
    firstChunkMs: chunks[0] ? chunks[0].at - began : null,
    firstOutputMs: frames[0] ? frames[0].at - began : null,
    encodedMatches,
    decodedMatches,
    encodeMs: encodedMatches ? encodeSum / encodedMatches : null,
    decodeMs: decodedMatches ? decodeSum / decodedMatches : null,
    maxMs: matched ? maxMs : null,
    warmMatches: warmEnd.length,
    warmEncodeP95: p95(warmEncode),
    warmDecodeP95: p95(warmDecode),
    warmP95: p95(warmEnd),
    late,
    tailMatches: tail.length,
    tailP95: p95(tail),
  };
}
