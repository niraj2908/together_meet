# Stage 3A-R5 · Physical findings and adaptive codecs

**2027-01-01 · Offline only.** Keep multiple candidates. The [owner observations](../engineering/OFFLINE_BROWSER_MATRIX.md) show iPad H.264 1080p deficits of 7 and 9 frames in Chrome and Safari, with iPad Chrome 720p complete. The original counts cannot locate the drop or distinguish power, implementation and scheduling effects. Prioritize paced VP8 and VP9 comparisons on mobile. Test H.264 launch separately. Never infer universal support, equivalent visual quality, thermal stability or successful negotiation.

## Evidence protocol

From `617704f` with the R5 changes, pinned Node and pnpm, run sequentially on the M1 8 GB Mac. Use `pnpm resources:check browser` before `node --conditions=source tests/browser/codecs.ts`, `pnpm lab:chromium` and `pnpm lab:webkit`. Use `pnpm lab:offline` for the [owner procedure](../engineering/OFFLINE_BROWSER_MATRIX.md). No trust changes or LAN delivery required.

- [Synthetic generator](../../tests/browser/codec-sample.ts) reuses R3 inputs. Batch flushes video every four submissions. Paced input follows a monotonic clock, rebases after missed periods and flushes at end. Both drain and close. These different buffering patterns and fixed run order confound comparisons.
- [Accounting](../../tests/browser/codec-metrics.ts) joins microsecond video timestamps across submissions, chunks and outputs. Count repeated and unknown timestamps independently. Separate first output since configuration probing from warm work submitted after that callback. Empirical nearest-rank p95 describes each small sample. Unmatched stage durations stay null. No timeline, payload or device identifier leaves the page.
- For Opus, count the union of decoded 48 kHz sample intervals and time each covered 960-sample input through its last required callback. Standalone WebKit reported a raw 312-sample gap. Its [Opus header](https://www.w3.org/TR/webcodecs-opus-codec-registration/) declared [312 priming samples](https://www.rfc-editor.org/rfc/rfc7845.html#section-5.1). Only normalize when every packet timestamp matches a continuous 20 ms grid, the first block is shortened exactly and all subsequent lengths and the drain block agree. Keep both counts. Missing header, additional loss or duplicate fails that rule. Chrome already emitted shifted PCM timestamps. Expect 648 padding samples for these short runs. PCM content fidelity remains unmeasured.

## One Chrome 159 offline run

38 jobs. Two-second batch and paced at two Opus rates and four video formats × four sizes, then eight-second paced Opus and VP8. 1,456/1,456 matched video outputs. No duplicate picture or missing sample in this run. Pairs below are **batch / paced**, ms. CPU approximates summed browser process CPU deltas, including synthetic generation and drains. Byte totals matched across modes for each listed configuration. Late counts exclude the startup group.

| Configuration | Bytes | CPU | First output | Warm end-to-end p95 | Paced late/warm |
| --- | ---: | ---: | ---: | ---: | ---: |
| VP8 720p | 263576 | 270.06 / 567.55 | 13.3 / 17.9 | 12.8 / 10 | 0/47 |
| VP8 1080p | 526442 | 1900.52 / 4747.69 | 53 / 33.4 | 32.7 / 347.6 | 22/59 |
| VP9 720p | 183384 | 637.62 / 644.34 | 33.2 / 41.4 | 17 / 11.5 | 0/47 |
| VP9 1080p | 379738 | 1837.47 / 1841.99 | 68.5 / 70.3 | 29.2 / 13 | 0/58 |
| H.264 720p | 237059 | 114.24 / 241.21 | 52 / 58.1 | 22.4 / 14.7 | 0/46 |
| H.264 1080p | 527005 | 209.44 / 355.7 | 94.7 / 74.8 | 34.4 / 17.2 | 0/58 |
| AV1 720p | 200076 | 692.22 / 1170.77 | 19.2 / 133.4 | 26.5 / 136.2 | 43/44 |
| AV1 1080p | 479837 | 2851.85 / 3004.58 | 42.2 / 113.3 | 60 / 112.1 | 55/56 |

The first H.264 180p batch needed 4,760.6 ms to first output. Later 1080p performance cannot predict cold launch. Repetition matters. A separate earlier paced VP8 1080p run missed 19/59 deadlines versus 22/59 here. Eight-second warm/final-two-second p95 was 21.3/21.2 ms for 24 kbit/s Opus and 13.5/10.6 ms for 720p VP8. This is a short stability check. A production soak remains outstanding.

## Adaptation and cost

The [controller](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md) emits suggestions only. With one illustrative CPU core, one focus slot, minimum 360p/15, measured candidates and AV1 off, link ceilings 96/105/2,000/5,000 kbit/s yielded control only, Opus 16 alone, VP8 360p and H.264 1080p respectively. The last two include Opus 24. H.264 720p used less CPU here while VP9 emitted fewer bytes. Check speech, legibility and startup before choosing an interview or classroom default. No provider billing or visual equivalence inferred.

Each of six nominal [replays](../../tests/media/trace.ts) (seeds 17/41/73 × two directions, 100 ms buffer) offers 45,000 markers. D alone accounts for 120 seconds × 50 markers/s × 6 = **36,000 withheld**. At 64/96 kbit/s the allowed wire budget is 35.2/60.8 after 20% headroom and 16 kbit/s control. Minimum speech costs (16 + 40) × 1.15 = 64.4. No narrower eligible alternative here. Separately, 2,120 random losses, 624 outage blocks and zero queue starvation. Between 100.5 and 112 kbit/s exclusive of the upper bound, compatible 16 kbit/s speech can fit where 24 fails, subject to the independent native ceiling. Do not count withheld markers as successful speech.

## Verification and limits

- `pnpm check` passed 128 unit and six integration tests, including local TLS delivery. No skips. [Codec regressions](../../tests/codec.test.ts) cover incomplete and reordered frames, priming, availability, changed evidence and deadlines. [Policy tests](../../tests/adaptive.test.ts) cover pressure, recovery, the speech floor and both buffer sizes.
- A cold Chrome suite stopped correctly at 7,256 ms elapsed on H.264, leaving AV1 untested in that attempt. The browser check now measures first H.264 separately (7,824 ms to output, 46.6 ms warm). All five warm jobs completed. Chrome exercised both themes, narrow layouts, touch, keyboard, cancellation, suspension and paced input. Standalone macOS WebKit matched 20/20 paced VP8 frames and rejected AV1 encoding. Keep its window visible. Hidden runs stopped and were repeated. No physical tests performed by the agent.
- Chrome RSS sampled up to 1,095.52 MiB, 486.27 after ten short repeats and 405.28 after one idle minute. Zero observed external page requests, capture attempts or storage entries. No test profiles remained. `node --conditions=source --expose-gc tests/media/benchmark.ts` after the unit resource check returned 6.14–9.04 µs mean per decision across five 10,000-decision blocks at 100 roster entries. The unchanged 29.2708 GB adaptive 40-minute worksheet case remains a model.
- Production JS and initial static gzip remained 76,209 and 88,964 B, within 150,000/500,000 B budgets. The optional page grew from 24,163 to 31,012 B (12,596 gzip) for timing, accounting and trial filters. No dependencies added, ₹0 spent. [ADR 0012](../architecture/decisions/ADR-0012-media-qualification.md) still blocks network media. [ADR 0013](../architecture/decisions/ADR-0013-device-lab-delivery.md) still requires separate approval for private delivery and trust. Repeat the [device matrix](../engineering/OFFLINE_BROWSER_MATRIX.md) with the revised counters. No sustained, financial or production qualification.
