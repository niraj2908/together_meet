# Stage 3A-R3 · Offline adaptive media and codecs

**Offline implementation verified. Network media remains NO-GO under [ADR 0012](../architecture/decisions/ADR-0012-media-qualification.md).** Baseline `a38b774`, 2026-12-31. No source capture, media sockets, provider, credentials, SFU or new dependencies. ₹0 additional spend.

The [engine](../../apps/web/src/media/adaptive.ts) and [shared thresholds](../../apps/web/src/media/quality.ts) replace the earlier test-only decision logic. Upload and download have separate clocks, estimates and recovery. Inputs must already be authorized. Hard limits and generation loss override recovery. Manual speech and interpretation outrank optional video. Returned IDs describe intended selections only. A caller must handle readiness, consent, stop, actual layer changes and disclosure of unavailable accessibility services. There is no automatic capture or application wiring.

## Reproduce sequentially

M1 8 GB, Node 26.15.1, pnpm 11.29.1. Use the [resource checks](../engineering/RESOURCE_STRATEGY.md) and existing offline frozen installation. The optional browser harness expects installed Chrome on macOS and read access to its own process samples.

```sh
pnpm resources:check unit
node --conditions=source --expose-gc tests/media/benchmark.ts
pnpm resources:check browser
node --conditions=source tests/browser/codecs.ts
pnpm resources:check verify
pnpm check
```

**119 passed**, 117 unit and two integration, zero skipped. Strict types, lint, formatting and production build passed in the 10.14 s final `pnpm check`. Database paths unchanged, DB suite omitted. Entry/runtime and initial static gzip remained 76,209 and 88,964 B. No lab markers in browser output. Free space during the hybrid extension 15.11 → 15.39 GiB including concurrent system changes. All operation checks cleared.

## Chrome 159.0.8154.113 observations

[Generator](../../tests/browser/codec-sample.ts) and [pipe harness](../../tests/browser/codecs.ts). One final two-second synthetic sequence per row, processed off real time. Opus mono 48 kHz, 20 ms chirp blocks at 16/24 kbit/s. Video uses 32 moving shapes with requested keyframes each second. [Rungs](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md) are 180/360/720/1080p at 10/15/24/30 fps. All 18 parameter pairs encoded and decoded on this build. Zero missing video frames out of 632. Opus produced 101 chunks and 96,648 decoded samples per 96,000 input samples including drain padding.

Ordered callback means and worst paired encode-to-decode time in ms include queueing. Wall includes setup. CPU sums common Chrome process deltas, including background work. RSS sums sampled processes in MiB and can count shared pages more than once. No hardware attribution, negotiated codec, rendering or population percentile inferred.

| Codec–height or rate | Bytes | Inputs/outputs | Encode / decode ms | Worst ms | Wall ms | CPU ms | RSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| opus-16 | 4406 | 100/101 | 0.32 / 0.06 | 2.1 | 108.7 | 63.99 | 925.27 |
| opus-24 | 6372 | 100/101 | 0.27 / 0.05 | 0.9 | 101.9 | 25.41 | 924.84 |
| vp8-180 | 31398 | 20/20 | 12.95 / 0.32 | 40.2 | 213.3 | 89.84 | 942.53 |
| vp8-360 | 84643 | 30/30 | 7.82 / 0.52 | 13 | 92.2 | 78.89 | 946.22 |
| vp8-720 | 263576 | 48/48 | 9.57 / 1.02 | 22.4 | 171 | 359.38 | 945.7 |
| vp8-1080 | 526442 | 60/60 | 27.48 / 1.85 | 83.5 | 633.8 | 2905.15 | 942.3 |
| vp09.00.40.08-180 | 26188 | 20/20 | 8.59 / 0.35 | 14.9 | 67.1 | 59.13 | 956.64 |
| vp09.00.40.08-360 | 60987 | 30/30 | 13.84 / 27.87 | 121.9 | 245.2 | 402.8 | 1063.25 |
| vp09.00.40.08-720 | 183384 | 48/48 | 19.98 / 3.37 | 63.2 | 358.7 | 938.1 | 1075.17 |
| vp09.00.40.08-1080 | 379738 | 60/60 | 22.49 / 3.67 | 79.1 | 499.7 | 1652.97 | 990.75 |
| avc1.42E028-180 | 33797 | 20/20 | 966.64 / 3.45 | 4804.4 | 4854 | 1311.37 | 938.05 |
| avc1.42E028-360 | 74327 | 30/30 | 14.5 / 2.66 | 54.9 | 139.5 | 89.92 | 921.91 |
| avc1.42E028-720 | 237059 | 48/48 | 17.22 / 1.95 | 49.4 | 295.3 | 143.47 | 920.88 |
| avc1.42E028-1080 | 527005 | 60/60 | 27.83 / 4.24 | 78.8 | 511.9 | 232.56 | 879.05 |
| av01.0.08M.08-180 | 30339 | 20/20 | 8.85 / 7.62 | 23.6 | 68.1 | 62.81 | 886.77 |
| av01.0.08M.08-360 | 48668 | 30/30 | 10.91 / 11.03 | 31.3 | 124 | 164.74 | 899.22 |
| av01.0.08M.08-720 | 200076 | 48/48 | 11.24 / 11.13 | 32.7 | 192.7 | 724.35 | 909.97 |
| av01.0.08M.08-1080 | 479837 | 60/60 | 26.42 / 38.62 | 150.5 | 629 | 2992.4 | 927.73 |

The first H.264 configuration stalled for seconds. Keep startup separate from subsequent sizes. 1080p VP8 and AV1 were CPU-intensive. Smaller output alone cannot select a codec. No cross-browser or physical low-end qualification.

Queue sizes sampled at ≤5 with a stop budget of eight. Input and output frames closed, codec queues drained. RSS 817.25 idle, 1,075.17 highest configuration sample, 927.73 warm, 932.72 after ten further 180p VP8 cycles, 658.55 after 60 s idle. No retained growth at that endpoint. RSS volatility precludes a long-run slope claim. Zero observed page network requests beyond the local document, WebSockets, device/peer/recording attempts, Web Storage entries, IndexedDB databases or Cache Storage names. Offline CDP target, restrictive CSP and blocked URLs. Only lengths and timings left the page. No leftover test profiles or matching processes. These are page and process checks, not host packet capture.

## Trace evidence and trade-offs

[Replay](../../tests/media/trace.ts) uses [A–F](../engineering/MEDIA_VALIDATION.md) rates, directional delays, jitter bounds and seeded marker loss. Seeds 17/41/73 × both directions × 100/500 ms buffers. Warm A for 60 s, then B, E up, E down, C, D, F, A for 120 s each. F halves both rates for the middle minute with 250 ms blackouts every 15 s. A separate fixed arm always offers 720p. Both prioritize speech. Synthetic feedback uses known path limits and profile pressure. Byte queues use 10 ms service slots and repeat in-memory 24 kbit/s Opus and VP8 chunk lengths excluding the final padding chunk. This simplified queue models discarded video bytes and speech markers. It does not implement native congestion control, FEC, playout or speech recognition.

| 540,000 offered markers per arm | Served | Withheld | Random loss | Blackout | Starved | Peak queued B | Video overflow B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Adaptive | 462,512 | 72,000 | 4,240 | 1,248 | 0 | 12,041 | 0 |
| Fixed | 507,260 | 0 | 9,316 | 1,248 | 22,176 | 91,228 | 666,040,653 |

**Adaptive served fewer total markers.** D falls below even the conservative 16 kbit/s speech wire allowance, so control-only denial accounts for all 72,000 omissions. Never score those as successful speech. Both arms restored a marker after all 96 blackouts within 85 ms of modeled restoration. The nominal-rate trace made seven height transitions, two reversals and returned to first video 6 s into final A after a healthy stretch beginning in F. E at exactly 1% loss holds back an upgrade. Tests caught a missed urgent stop between votes. Fast reports now tighten immediately without accelerating recovery.

**Decision overhead.** After 10,000 warm decisions, five blocks of 10,000 including feedback creation and assertions. The hybrid review caught repeated speaker IDs displacing an audible speaker and mispricing the reserved slot. Count distinct eligible IDs and subtract the actual last selection. A regression exercises unequal rates. Before this correction, block means ranged 0.34–1.21 µs for two people and 3.63–6.13 µs for 100 roster entries. Final ranges 0.34–0.82 and 6.24–10.54 µs respectively, with ≤9 visible candidates. Distinct accounting adds a bounded scan. Total CPU including forced collections 98.26/492.45 ms. Final post-GC heap deltas +157,424/+7,336 B, RSS +704,512/+131,072 B. One process, no real clients. All six egress totals unchanged.

## Modeled SFU output

[Cost experiment](../../tests/media/benchmark.ts) repeats the trace to 40 minutes of full overlap. Two continuous talkers each hear one remote voice, everyone else hears two. Same [Typical](../infrastructure/MEDIA_CAPACITY.md) fixed focus plus up to three thumbnails versus Balanced subscription ceilings with all requested layers assumed available. Integrate kbit/s × seconds ÷ 8,000,000 for decimal GB. For a billed rate R per GB, multiply either GB column by R for transfer per meeting or MB by R/1,000 per participant-minute. Excludes relay, compute, control, rounding and support. Savings include ramp-up and unusable intervals.

| People | Fixed GB | Adaptive GB | Fixed MB/min/person | Adaptive MB/min/person | Reduction % | Video cut GB | Withheld speech GB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 0.955 | 0.424 | 11.937 | 5.3003 | 55.5979 | 0.5254 | 0.0055 |
| 5 | 3.3075 | 1.4268 | 16.5376 | 7.1342 | 56.8609 | 1.8586 | 0.0221 |
| 10 | 6.6592 | 2.8923 | 16.648 | 7.2308 | 56.5667 | 3.7172 | 0.0497 |
| 25 | 16.7142 | 7.2887 | 16.7142 | 7.2887 | 56.392 | 9.293 | 0.1325 |
| 50 | 33.4726 | 14.6161 | 16.7363 | 7.308 | 56.3341 | 18.586 | 0.2705 |
| 100 | 66.9893 | 29.2708 | 16.7473 | 7.3177 | 56.3052 | 37.172 | 0.5465 |

For interviews, prioritize both voices and preserve interpretation. For classrooms, limit visible decoders and preselect the next speaker. For general calls, make omitted talkers and control-only periods explicit. No measured financial savings or evidence of customer outcomes. Native forwarding expiry, control qualification, authorized independent observation, physical-device energy, speech intelligibility and all [release gates](../engineering/MEDIA_VALIDATION.md) remain open.

## Hybrid extension

Follow the [single compatibility matrix and owner procedure](../engineering/OFFLINE_BROWSER_MATRIX.md). The 21,398 B HTML file contains its own hash-pinned script and no external assets. No capture, playback, account access or automatic export. The generated offline data URL decodes to identical bytes. CSP and a unit test constrain the portable artifact. Disabled controls and explicit outcomes separate unavailable APIs, rejected configurations, interrupted checks and incomplete output.

- Chrome rerun reproduced all 18 configurations, 632/632 video frames, marker totals and zero observed external page requests, capture attempts and storage entries. First H.264 took 4.94 s. Sampled RSS 895.73 MiB idle, 1,129.61 highest, 929.44 warm, 936.94 after ten more cycles and 611.23 after one idle minute.
- The Chromium page test passed 18 layout/theme combinations, touch, keyboard focus and activation, reduced motion, stop, real tab switch plus protocol freeze/resume and explicit restart. At 4× CPU slowdown on 320×650, VP8 decoded 20/20 in 279.7 ms. Missing API, hung probe, pressure stop and late completion were injected. Thirteen cancel cycles kept 12 summaries and Clear removed all. No physical heat or OS eviction test.
- WebKit required a visible window and native event processing to test without overriding background protection. Opus returned 101 outputs, each supported 180p video produced 20/20. Opus/VP8/VP9/H.264 bytes were 6,118/25,968/21,841/37,683. AV1 encoder unsupported at that configuration. No extra resource timing entries. The temporary host and Chrome profiles were removed.
- Both page runners replayed six nominal traces, zero starved, 36,000 withheld, 85 ms maximum modeled marker recovery. Display timing over 120 ticks averaged 16.7 ms on both, maxima 16.8/18 ms in Chrome/WebKit. Display ticks do not measure decode latency. A connected phone or tablet supplies usability evidence only. Mobile file launch, actual Safari, Android, thermal limits and independently timed forwarding remain open.

## Manual staging inventory

Existing owner edits to `AGENTS.md` excluded.

```text
PROGRESS.md
README.md
apps/web/src/media/adaptive.ts
apps/web/src/media/quality.ts
docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md
docs/engineering/MEDIA_VALIDATION.md
docs/engineering/OFFLINE_BROWSER_MATRIX.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/infrastructure/MEDIA_CAPACITY.md
docs/reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
package.json
tests/adaptive.test.ts
tests/browser/codec-sample.ts
tests/browser/codecs.ts
tests/browser/hybrid.ts
tests/browser/lab-page.ts
tests/browser/lab.html
tests/browser/lab.ts
tests/browser/webkit.m
tests/browser/webkit.ts
tests/media-preflight.test.ts
tests/media/benchmark.ts
tests/media/model.ts
tests/media/trace.ts
tests/offline-lab.test.ts
```
