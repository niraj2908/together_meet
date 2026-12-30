# ADR 0009 · First media prototype

Proposed 2026-12-22 for Niraj Kumar Singh. Refines [0002](ADR-0002-media-strategy.md). **Test a single-region SFU with mediasoup v3 first. No technology accepted or installed.** Compare self-hosted LiveKit on identical traces. Retain Janus VideoRoom as a fallback and the original Cloudflare comparison behind the [spending gate](../../infrastructure/COST_ANALYSIS.md). Require separate authorization for experiments.

**Stage 3A disposition · 2026-12-30.** [Source qualification](../../reports/STAGE_03_A_MEDIA_PREFLIGHT.md) stopped at the independent cutoff gate for stock mediasoup 3.40.0. Reject adoption of this configuration. Keep the topology comparison open. The score cannot override [ADR 0010](ADR-0010-media-authority.md). No competing stack trial or install.

## What the evidence supports

Sources reviewed 2026-12-22. Product guidance describes behavior and planning ranges. It cannot identify a proprietary algorithm or predict our capacity.

| Evidence | Consequence for Together Meet |
| --- | --- |
| [Google Meet controls](https://support.google.com/meet/answer/9302964?hl=en) expose separate send and receive resolution and audio-only reception. | Separate the two adaptation loops. Respect an explicit lower cap. |
| [Zoom desktop guidance](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0060748) describes network adaptation and recommends 3.8/3.0 Mbps up/down for group 1080p. | Budget uplink independently and test asymmetric paths. Those figures are not WebRTC layer prices. |
| [Teams network planning](https://learn.microsoft.com/en-us/microsoftteams/prepare-network/) prioritizes audio during scarcity and identifies layout, resolution and frame rate as traffic drivers. | Test voice during layout churn and steady two-party calls. |
| [MacMillan et al., 2021](https://arxiv.org/abs/2105.13478) measured unequal sharing under contention and utilization recovery after constraints. | Replay competing flows and measure recovery. Historic results do not rank today's products. |

## Decision matrices

Scores are engineering judgments from 1 (poor fit) to 5 (strong fit). Each total is the sum of score × percentage weight divided by 100. Confidentiality, enforceable cutoff, interoperability, spending and [validation](../../engineering/MEDIA_VALIDATION.md) are vetoes regardless of score.

| Topology | Privacy and enforcement 35 | Endpoint scaling 30 | Operating simplicity 20 | Audio resilience 15 | /5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full mesh | 2 | 1 | 4 | 2 | 2.10 |
| MCU mixing | 1 | 5 | 1 | 4 | 2.65 |
| Selective forwarding | 4 | 4 | 3 | 4 | 3.80 |

[Topology definitions](https://www.rfc-editor.org/rfc/rfc7667.html). At 100, mesh has 4,950 peer pairs, up to 99 sends per publisher and no trusted forwarding cutoff. Avoid a second direct-call path even at two. A mixer reduces receiver work but server decoding conflicts with protected media and requires encode capacity. An SFU selects encoded streams. Cost still scales with fan-out and clients still decode each subscription. Keep audio overlap in the [model](../../infrastructure/MEDIA_CAPACITY.md).

| Self-hosted candidate | Explicit path control 35 | Adaptation 25 | Integration speed 20 | Operations 10 | Endpoint protection fit 10 | /5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| mediasoup | 5 | 5 | 2 | 3 | 3 | 4.00 |
| LiveKit | 2 | 5 | 5 | 4 | 4 | 3.75 |
| Janus VideoRoom | 3 | 4 | 2 | 3 | 3 | 3.05 |

- **mediasoup** leaves [signaling to us](https://mediasoup.org/documentation/v3/communication-between-client-and-server/) and exposes [per-consumer layers, pause and close](https://mediasoup.org/documentation/v3/mediasoup/api/). This favors explicit per-direction permissions without a second independently reusable room token. Costs include protocol maintenance, native binaries and [single-core router placement](https://mediasoup.org/documentation/v3/scalability/). A stalled Node process may leave native forwarding alive. No autonomous lease guarantee assumed.
- **LiveKit** provides [visibility-aware subscriptions](https://docs.livekit.io/transport/media/subscribe/), [simulcast and Dynacast](https://docs.livekit.io/transport/media/advanced/) and [endpoint encryption with application key handling](https://docs.livekit.io/transport/encryption/). Its [grant lifecycle](https://docs.livekit.io/frontends/reference/tokens-grants/) distinguishes initial expiry from reconnect and documents that self-hosted removal does not invalidate existing tokens. [Distributed operation](https://docs.livekit.io/transport/self-hosting/distributed/) adds Redis and still places a room on one node. Require an enforceable guard for every connection and reconnect before considering adoption.
- **Janus** supports [VideoRoom multistream, simulcast, moderation and an encryption flag](https://janus.conf.meetecho.com/docs/videoroom.html). Publishing and subscribing use separate peer connections. Kicking alone permits rejoin. Budget plugin handle cleanup and independently verify device binding and encryption epochs.
- **coturn** is a relay candidate for all three, outside the SFU score. Its [short-lived credential facilities](https://github.com/coturn/coturn/wiki/turnserver) and [peer filters and quotas](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf) need tests against a pinned build. A relay cannot authorize a room.

Moving ten weight points from control to integration puts LiveKit at 4.05 and mediasoup at 3.70. Prefer the simpler SDK if it passes the same separation, lease and recovery tests with lower upkeep. Reopen selection if the worker saturates, protected layers break, dependencies fail review or neither candidate can stop isolated flows. Never ship on scores. Before any install, record exact builds, [license, native artifact, script and advisory review](../DEPENDENCY_POLICY.md), storage preflight and a zero-spend test boundary. See [0010](ADR-0010-media-authority.md) for the first falsification test.
