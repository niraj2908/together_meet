# Media capacity worksheet

**Stage 2.4 planning estimates.** No media benchmark, vendor capacity claim or pricing commitment. Use for sensitivity and to size experiments. Every rate, traffic mix, processing cost and buffer coefficient below is an explicit hypothesis. Replace with [paired measurements](../engineering/MEDIA_VALIDATION.md) before provisioning. One room, N people including the host, one endpoint each, steady 2,400 seconds. This full-load integral is a planning bound. Actual overlapping attendance is shorter under post-start admission. No sharing, recording, extra devices or warm spares included.

## Inputs and reproducible calculation

Decimal kbit/s payload, one audio stream per active microphone, all other mics explicitly muted. Every active audio stream reaches N−1 others. No self-subscription. In the baseline scenarios every video publisher sends all listed layers continuously, even if some are not requested. Each receiver chooses at most one layer per source. No DTX or layer suspension savings. Typical assumes three encodings on capable devices. Stress is a hypothetical unrestricted fan-out beyond the proposed client and placement limits. Use it for sensitivity and denial tests only.

| Profile | Open mics A × audio b | Each sender u | Video tiles k and payload v per receiver | Extra factor h | Relay share r |
| --- | --- | --- | --- | ---: | ---: |
| Low | 1 × 16 | 0 | 0 | 1.08 | 0 |
| Typical | 2 × 24 | 150 + 400 + 1200 | k = min(4,N−1), v = 1200 + 150(k−1) | 1.15 | 0.20 |
| Stress | N × 32 | 150 + 400 + 2500 | k = min(9,N−1), v = 2500 + 400(k−1) | 1.25 | 1 |

Budget 50 packets/s per open mic (20 ms) and 1,000 B average video payload. Add 100 B per packet for IP, UDP, RTP extensions and protection, then h for feedback, repair and variability. Thus a 16 kbit/s microphone alone can cost 60.48 kbit/s. Validate actual packetization, redundancy, padding, keyframe bursts and TCP retransmissions. These allowances are not hard ceilings.

```text
F = A(N−1)                                    directed audio deliveries
pi = 50A + Nu/8                               ingress packets/s before h
po = 50F + Nv/8                               egress packets/s before h
I = h(Ab + Nu + 0.8pi)/1000                   SFU ingress Mbps
O = h(Fb + Nv + 0.8po)/1000                   SFU egress Mbps
P = h(pi + po)                                packet events/s
U = h(b + 40 + 1.1u)/1000                     active sender Mbps
V = h(min(A,N−1)(b + 40) + 1.1v)/1000          busiest receiver Mbps
R = ceil(rN)                                  relayed endpoints
q = R/N                                       expected traffic fraction
T = 1.06q(I + O)                              TURN outgoing Mbps across both legs
GB = 0.3O                                     SFU egress in 40 min
```

U and V are separate maxima. Means are I/N and O/N. Assume representative relay placement, with a 6% wrapper allowance on relayed traffic. TURN receives roughly T and sends T, hence ~2T aggregate NIC load. Count up to 2R allocations for two bundled transports per endpoint plus parallel candidates and restart overlap. For biased placement replace q(I+O) with the sum of the selected clients' actual up and down rates. Reserve all-relay capacity or limit new connections before a relay surge.

## Compute assumptions

Use **busy core equivalents / working MiB**. No clock-speed conversion to an M1 or a hosted SKU is justified. Round server memory up. Charge one isolated process baseline per room for this experiment. Define B(x) = x × 1,000,000 / (8 × 1,048,576) MiB/s at x Mbps.

- SFU S = 0.10 + 8 × P / 10⁶ cores. Memory = 128 + 2N + (A + F + NL + Nk)/16 + 0.25B(I+O). L is 0 or 3 sent video layers. Allow 2 MiB per endpoint, 64 KiB per source layer or forwarded stream and 250 ms of combined-rate history and working buffers. This does not authorize 250 ms of queuing.
- TURN with R > 0 uses 0.05 + 4qP/10⁶ cores and 48 + R/2 + 0.10B(T) MiB. One modeled relay forward includes receiving and sending. Otherwise zero. Profile TLS, allocations and reconnect handshakes separately.
- Client incremental budget uses layers (width × height @ fps) 320×180@10, 640×360@15, 1280×720@24 and 1920×1080@30 in increasing bitrate order. Evaluate at 12 ms per encoded megapixel and 6 ms per decoded megapixel. Sum pixels × fps / 10⁶ over active layers for each direction. Multiply by 0.012 and 0.006 respectively, then add 0.003 per audio path. Buffer MiB = six 1.5 B/pixel surfaces per sent layer and received tile, plus 1/16 MiB per audio path. Use 1 + min(A,N−1) paths as a conservative bound, even when maxima occur on different clients. Excludes browser base, camera buffers, hardware surfaces outside this allowance, effects and JS. Measure process-tree and graphics memory on devices.

## Scenario outputs

U/V and I/O in Mbps. R/T is endpoint count / relay egress Mbps. Events are thousands/s. Core and memory columns use the assumptions above, with no utilization margin yet. All results use unrounded inputs.

| Profile | N | U / V | I / O | GB | R / T | k events/s | SFU | TURN | Client |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Low | 2 | 0.060 / 0.060 | 0.06 / 0.06 | 0.02 | 0 / 0.00 | 0.11 | 0.101 / 133 | 0.000 / 0 | 0.006 / 0.1 |
| Low | 5 | 0.060 / 0.060 | 0.06 / 0.24 | 0.07 | 0 / 0.00 | 0.27 | 0.102 / 139 | 0.000 / 0 | 0.006 / 0.1 |
| Low | 10 | 0.060 / 0.060 | 0.06 / 0.54 | 0.16 | 0 / 0.00 | 0.54 | 0.104 / 149 | 0.000 / 0 | 0.006 / 0.1 |
| Low | 25 | 0.060 / 0.060 | 0.06 / 1.45 | 0.44 | 0 / 0.00 | 1.35 | 0.111 / 180 | 0.000 / 0 | 0.006 / 0.1 |
| Low | 50 | 0.060 / 0.060 | 0.06 / 2.96 | 0.89 | 0 / 0.00 | 2.70 | 0.122 / 232 | 0.000 / 0 | 0.006 / 0.1 |
| Low | 100 | 0.060 / 0.060 | 0.06 / 5.99 | 1.80 | 0 / 0.00 | 5.40 | 0.143 / 335 | 0.000 / 0 | 0.006 / 0.1 |
| Typical | 2 | 2.287 / 1.592 | 4.57 / 3.18 | 0.95 | 1 / 4.11 | 1.08 | 0.109 / 133 | 0.052 / 49 | 0.453 / 18.4 |
| Typical | 5 | 2.287 / 2.234 | 11.22 / 11.03 | 3.31 | 1 / 4.72 | 3.02 | 0.124 / 142 | 0.052 / 49 | 0.466 / 20.0 |
| Typical | 10 | 2.287 / 2.234 | 22.28 / 22.20 | 6.66 | 2 / 9.43 | 6.04 | 0.148 / 155 | 0.055 / 50 | 0.466 / 20.0 |
| Typical | 25 | 2.287 / 2.234 | 55.49 / 55.71 | 16.71 | 5 / 23.58 | 15.09 | 0.221 / 196 | 0.062 / 51 | 0.466 / 20.0 |
| Typical | 50 | 2.287 / 2.234 | 110.83 / 111.58 | 33.47 | 10 / 47.15 | 30.19 | 0.342 / 263 | 0.074 / 54 | 0.466 / 20.0 |
| Typical | 100 | 2.287 / 2.234 | 221.52 / 223.30 | 66.99 | 20 / 94.30 | 60.38 | 0.583 / 398 | 0.098 / 60 | 0.466 / 20.0 |
| Stress | 2 | 4.284 / 3.528 | 8.57 / 7.06 | 2.12 | 2 / 16.56 | 1.98 | 0.116 / 134 | 0.058 / 50 | 1.174 / 38.2 |
| Stress | 5 | 4.284 / 5.448 | 21.42 / 27.24 | 8.17 | 5 / 51.58 | 6.84 | 0.155 / 144 | 0.077 / 52 | 1.245 / 44.3 |
| Stress | 10 | 4.284 / 8.648 | 42.84 / 86.48 | 25.94 | 10 / 137.07 | 19.92 | 0.259 / 166 | 0.130 / 55 | 1.364 / 54.5 |
| Stress | 25 | 4.284 / 9.998 | 107.09 / 249.94 | 74.98 | 25 / 378.45 | 73.24 | 0.686 / 247 | 0.343 / 66 | 1.409 / 55.5 |
| Stress | 50 | 4.284 / 12.248 | 214.19 / 612.38 | 183.71 | 50 / 876.16 | 224.61 | 1.897 / 447 | 0.948 / 84 | 1.484 / 57.0 |
| Stress | 100 | 4.284 / 16.748 | 428.38 / 1674.75 | 502.43 | 100 / 2229.31 | 761.72 | 6.194 / 1091 | 3.097 / 125 | 1.634 / 60.1 |

**Cross-check.** Typical 100 has F = 198, k = 4, pi = 21,975 and po = 30,525. O = 1.15 × (4,752 + 165,000 + 24,420)/1,000 = 223.2978 Mbps. Over 40 minutes that is 66.98934 GB and 4,000 participant minutes. T adds 28.29 GB through relay outputs. The [control plane](../architecture/MEDIA_ARCHITECTURE.md) has separate watch, transaction and lease costs.

## Constrained audio · receiver budget

For m distinct **remote** talkers, 0 ≤ m ≤ N−1, the receiver needs m × h(b + 40) kbit/s. Each unmuted publisher sends one stream, independent of m. The table prices continuous 20 ms packets with no DTX savings. Here use h = 1.15 even for constrained 16 kbit/s speech, above the optimistic Low scenario. The last column tests 32 kbit/s and h = 1.25. Include any extra protection and measured packet overhead before authorizing more sources.

| Remote sources | 16 × 1.15 profile | 24 × 1.15 profile | 32 × 1.25 profile |
| --- | ---: | ---: | ---: |
| 1 | 64.4 | 73.6 | 90 |
| 2 | 128.8 | 147.2 | 180 |
| 3 | 193.2 | 220.8 | 270 |
| 4 | 257.6 | 294.4 | 360 |
| 5 | 322 | 368 | 450 |
| 10 | 644 | 736 | 900 |
| N−1 at N = 100 | 6,375.6 | 7,286.4 | 8,910 |

For each [network cell](../engineering/MEDIA_VALIDATION.md), use a separate planning envelope W = max(0, 0.80 × directional link kbit/s − control reserve). Start with 16 kbit/s per direction for control and raise it to measured demand when larger. This is an assumption to challenge with full rosters, renewal and signaling. Keep h for media overhead. Apply the 20% link margin once. The values below are **before** video. Counts are floor(Wdown / stream cost), capped at N−1 for a 100-person room, before the four-decoder policy.

| Cell | Raw up/down kbit/s | W up/down | Remote fits at 64.4 / 73.6 / 90 | Result |
| --- | ---: | ---: | ---: | --- |
| C | 320 / 550 | 240 / 424 | 6 / 5 / 4 | One upstream fits. Four down at 90 leave 64 kbit/s, below even a 180p tile. |
| D | 64 / 96 | 35.2 / 60.8 | 0 / 0 / 0 | No reliable two-way speech budget. Even 64.4 exceeds raw uplink. |
| E, weak send | 180 / 6,000 | 128 / 4,784 | 74 / 65 / 53 | Preserve receive quality, send voice first. |
| E, weak receive | 6,000 / 250 | 4,784 / 184 | 2 / 2 / 2 | Two adverse sources leave 4 kbit/s. Reserve a slot for transitions or require explicit switching. |

These are feasibility bounds. Use each publisher's enforced wire cap, or conservative upper cost including repair, for a heterogeneous set. Recompute on route change. For an SFU delivering at most K audio streams per receiver, replace F in the egress and event formulas by the sum of actual authorized deliveries, at most min(A(N−1), NK). Keep A on ingress. Charge transition overlap too. At 100 open mics, K = 4 and 90 kbit/s, audio egress is bounded at 36 Mbps versus 891 Mbps unrestricted. This saves forwarding by excluding sources and cannot demonstrate equivalent listening quality. See [selection and overlap](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md).

## Worker and relay sensitivity

Use S(c) = 0.10 + cP/10⁶ busy cores for **one router on one worker**. Each c (µs/event) is hypothetical. Keep h in P. As an additional loss shock, replay 10% more **outgoing** packets above the Typical allowance (0.1 × 30,525 × 1.15 events/s). Add a 120 kB payload keyframe delivered once to the worker and to 99 receivers, 120 packets × 100 paths. That is 12,000 extra events in one second, or 48,000/s during 250 ms. These are alternative measurement windows on the same burst. Price 100 B headers per extra packet. The short burst alone adds 418.176 Mbps attempted egress. Do not flush stale frames to achieve this rate.

| 100-person case | Events/s | 4 µs | 8 µs | 12 µs | 16 µs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Typical | 60,375 | 0.342 | 0.583 | 0.825 | 1.066 |
| Extra repair | 63,885.375 | 0.356 | 0.611 | 0.867 | 1.122 |
| Repair + keyframe, 1 s | 75,885.375 | 0.404 | 0.707 | 1.011 | 1.314 |
| Repair + keyframe, 250 ms | 111,885.375 | 0.548 | 0.995 | 1.443 | 1.890 |
| Degraded, two 24 kbit/s talkers, one 150 kbit/s layer sent and one received per endpoint, h = 1.15 | 15,812.5 | 0.163 | 0.227 | 0.290 | 0.353 |

**Placement rule.** Fit c from measured CPU/event slopes including protected forwarding, repair and loss. Include fixed load and all colocated rooms. Reserve a whole equivalent spare in a separate failure domain for the largest lost placement, including its NIC, relay ports and memory. Apply the same tests after that loss. Require ≤0.60 sustained core and ≤60% per NIC direction including expected repair over 10 s windows, ≤70% working memory and ≤0.85 core and ≤85% NIC per direction in the 250 ms burst test. A clipping CPU meter at 100% can mask backlog. Require no safety deadline, audio or queue breach. These are provisional admission ceilings, stricter than steady-state percentile reporting.

At 8 µs Typical alone fits but repair and burst fail. Suspend unseen layers, pace/coalesce keyframes, cut thumbnails, step down focus and retest. The degraded row prices steady load only. Recalculate repair, largest remaining keyframe and failover before permitting even degraded placement. Also test voice-only. If no safe placement exists, drain, refuse new media and preserve control and authorized audio within budget. Never count spare cores as extra capacity for one router. Loss of a spare freezes new placements until redundancy returns.

Relay load can concentrate on the busiest clients. Three Typical rooms simultaneously losing direct UDP would need 300 relayed endpoints, 600 steady allocations assuming two transports each before overlap and 1,414.53 Mbps of relay egress, versus 282.91 Mbps at representative 20%. Recheck inbound capacity separately. Two equal relay locations surviving either loss would each need ≥2,357.55 Mbps in each direction at 60% utilization for the all-relay case, plus measured burst and restart allowance. Cap or deny before exceeding the tested envelope.

## Endpoint minutes and layer demand

[Offline adaptation comparison](../reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) integrates subscription ceilings over 40 minutes against this fixed Typical profile. Track withheld speech separately. Retain the original placement and relay reserves until achieved, delivered and billed traffic are independently measured.

One Mbps sustained for one minute is 7.5 decimal MB. For one endpoint per person, SFU MB out per participant-minute = 7.5O/N. With changing attendance divide integrated bytes by actual participant-minutes. Track provider connection minutes separately. The columns are **modeled wire loads**, with no provider rounding or billing deductions. Monthly columns are GB of O alone for completed 40-minute hundred-person rooms.

| 100-person profile | MB in / participant-min | MB out / participant-min | GB for 1 room | 10/month | 30/month | 100/month |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low | 0.005 | 0.449 | 1.80 | 17.96 | 53.89 | 179.63 |
| Typical | 16.614 | 16.747 | 66.99 | 669.89 | 2,009.68 | 6,698.93 |
| Stress | 32.128 | 125.606 | 502.43 | 5,024.25 | 15,072.75 | 50,242.50 |
| Mixed | 5.941 | 8.256 | 33.02 | 330.24 | 990.72 | 3,302.41 |
| Mixed with suspension | 4.660 | 8.256 | 33.02 | 330.24 | 990.72 | 3,302.41 |

**Mixed example.** Two open 24 kbit/s microphones, h = 1.15. Thirty Voice Only clients, 50 Balanced sending 150 + 400 and receiving 400 + 3 × 150, 20 High Quality sending 150 + 400 + 1,200 and receiving 1,200 + 3 × 150. Each profile stays below its own ceiling. Replace Nu and Nv in the worksheet with sums of 62,500 and 75,500 kbit/s. I/O = 79.2097/110.0803 Mbps. With both talkers in the Balanced cohort, concentrating 20 relays on the high receivers costs 94.30 Mbps outgoing versus 40.13 Mbps for a representative fifth. Count the actual audio paths in either case.

Only five publishers have 720p demand. Suspending the other 15 top layers for 75% of the meeting removes 13,500 kbit/s average payload. I drops to 62.1322 Mbps. O stays unchanged because nobody subscribed to those layers. Reprice activation keyframes, minimum dwell, participant churn and reconnect duplication. Cutting subscriptions reduces billed downstream traffic only where the meter counts the avoided bytes.

**Guardrail.** Thirty Mixed rooms would approach 1,000 GB even before extras. With an illustrative 1,000 GB allowance and the existing 80% freeze, only 24 whole Mixed rooms fit below 800 GB on O alone. This is a sensitivity example, never an approval. Reserve the worst enforceable paths and overlap atomically before issuing or upgrading, subtract already used and held units, reconcile actual billed legs, minutes, taxes, limits and rounding. Release unused holds only after confirmed teardown or proven expiry. Reapply [spend controls](COST_ANALYSIS.md) on stale meters and at each renewal. A free allowance without an enforceable hard stop remains unavailable.

## Sizing and cost decisions

### Stage 3A sensitivity, no packet samples

[Reproducible model](../../tests/media/model.ts) using Typical above. For comparison only, assume both outgoing interfaces are charged independently at one abstract cost unit per GB. The last column assumes 95% workflow completion and the same traffic for each failed attempt. Vary actual overlap, abandonment and exemptions using the [accounting method](../business/UNIT_ECONOMICS.md). No tariff or validated conversion rate is implied.

| N | Events/s | SFU GB | Relay GB | Units/person-minute | Units/40 min full overlap | Units/success |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 1,078.125 | 0.955 | 1.234 | 0.02736 | 2.188 | 2.304 |
| 5 | 3,018.75 | 3.308 | 1.415 | 0.02361 | 4.722 | 4.971 |
| 10 | 6,037.5 | 6.659 | 2.829 | 0.02372 | 9.488 | 9.988 |
| 25 | 15,093.75 | 16.714 | 7.073 | 0.02379 | 23.787 | 25.039 |
| 50 | 30,187.5 | 33.473 | 14.145 | 0.02381 | 47.618 | 50.124 |
| 100 | 60,375 | 66.989 | 28.291 | 0.02382 | 95.280 | 100.295 |

The [trial](../reports/STAGE_03_A_MEDIA_PREFLIGHT.md) provided no measured CPU/event slope. At N=100 the sustained 0.60-core gate leaves (0.60−0.10) × 10⁶ / 60,375 ≈ 8.28 µs/event before additional repair. At 111,885.375 burst events/s the 0.85 ceiling allows about 6.70 µs. Include measured fixed load, spare placement, relay, database, support and failure costs before any commercial quote.

- **Utilization.** Target ≤60% sustained CPU per worker and per-direction NIC, ≤70% memory. Divide demand by those fractions before rounding up. Typical 100 barely fits the baseline steady estimate. The sensitivity gates above govern admission. At 60,375 events/s, only 8.28 µs/event remain after fixed CPU. Doubling the assumed cost to 16 µs raises S to 1.066 cores. One [mediasoup router](https://mediasoup.org/documentation/v3/scalability/) cannot borrow the next core. Stress 100 alone would exceed both one worker and a gigabit egress link. Reject unsafe placements. Test smaller layouts, router partitioning or another candidate before committing.
- **Concurrent rooms.** With C identical independent rooms multiply totals by C, add other workloads, then reserve failure capacity. Three typical hundreds give 664.57/669.89 Mbps SFU, 282.91 Mbps relay egress, 200.97 GB SFU output, 12,000 participant minutes, 1.749 SFU and 0.295 TURN busy cores. Allow at least three separate SFU workers plus one spare of equal size on a different failure domain. Budget ~1,194 MiB SFU and 180 MiB TURN working memory before margins and spare. Use per-node placement checks. One shared 1 Gbps NIC already fails the 60% target.
- **Forks to test.** All 100 speaking creates 9,900 audio deliveries, 891 Mbps alone under stress assumptions. Unrestricted 99-way 1080p reception would add 34,031.25 Mbps of video at h = 1.25. Never schedule that fan-out. Model a future shared screen by adding publisher layers and actual receivers and displacing a tile where possible. Add every companion as an endpoint, even when it costs no seat.
- **₹0 local.** Small synthetic pairs and traces only after review. Use the [workstation preflight](../engineering/RESOURCE_STRATEGY.md), one heavy job at a time. Stop before memory pressure or swap destabilizes control. No public reachability assumed.
- **Self-hosted.** Sum instance-hours, public IPs, certificates, monitoring, backup, control/database and metered network legs. For independently charged SFU and relay egress, transfer cost = 0.3 × C × (O × SFU price/GB + T × relay price/GB) per 40 minutes. Exclude free internal legs only after confirmation. All-relay typical 100 makes T = 471.51 Mbps. Relay location matters.
- **Managed, checked 2026-12-22.** [Cloudflare](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) shares 1,000 GB monthly between SFU and TURN, then USD 0.05/GB with same-service paths exempt from double billing. If only modeled O were counted, 14 typical hundreds fit arithmetically, before other use or reserves. [LiveKit Build](https://docs.livekit.io/deploy/admin/quotas-and-limits/) lists 100 concurrent participants, 5,000 WebRTC participant minutes and 50 GB downstream. A typical hundred exceeds that transfer allowance on our wire estimate and leaves no spare participant slots. Reconcile provider definitions against actual counters. Neither example authorizes sign-up. Apply [hard cost controls](COST_ANALYSIS.md) before any public test. No hard cap means no activation.
