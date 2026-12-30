# Stage 3A-R1 · Independent expiry and burst pressure

**NO-GO for WebRTC execution, adoption and Stage 3B.** Baseline `199d2ad`, 2026-12-30–31. The [owner exception](STAGE_03_A_MEDIA_PREFLIGHT.md) covers isolated synthetic work only. This run added test fixtures. Application, grants, database roles, migrations and customer meetings are unchanged. No personal devices, media, external relay, paid service or deployment. Spend ₹0.

## What stopped the candidate

| Finding | Evidence and disposition |
| --- | --- |
| Critical · native expiry unproven | The [pinned worker review](STAGE_03_A_MEDIA_PREFLIGHT.md) follows [3.40.0 WebRTC send](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/RTC/WebRtcTransport.cpp#L787-L832) through the tuple into [UDP](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/handles/UdpSocketHandle.cpp#L164-L224) or [TCP](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/handles/TcpConnectionHandle.cpp#L288-L366). [libuv datagrams](https://docs.libuv.org/en/v1.x/udp.html) and [streams](https://docs.libuv.org/en/v1.x/stream.html) can queue sends. No demonstrated lease enforcement covers those queues, OS residence or relay egress. No observation of stale SFU traffic either. |
| Critical · observation incomplete | No independent last-hop clock/tap, forced private relay or verified bounded network tail. The counter experiment below bounds individual echoes on this host. It cannot certify a different path, suspend between the last check and syscall, or bound future queue residence. |
| High · control burst | Original simultaneous eight-caller deadline miss stands. The old run did not separate scheduling, checkout and lock delays. Same-root syncs update contact and serialize on the [root row](../../apps/api/migrations/0017_planning.sql). A forced pair confirmed blocking via `pg_blocking_pids`. This mechanism can amplify latency. Attribution of the historical miss to one cause remains unknown. |

**Selection.** Seek upstream-supported generation checks on every ingress and final native output, extending through bounded or expiring downstream writes. Lowest expected latency and no extra forwarding hop. A permanent worker fork adds release and security maintenance. [DirectTransport](https://mediasoup.org/documentation/v3/mediasoup/api/#DirectTransport) exposes application RTP, leaving separate WebRTC termination and its queues to secure. A separate guard adds copies, CPU, delay and failure handling. It needs authenticated per-route mapping or whole-bundle fencing, since address filtering cannot separate protected tracks. JS closure, ICE consent and controller watchdogs fail under controller loss. Keep [alternatives](../architecture/decisions/ADR-0009-media-pilot.md) behind the same proof gate. No second stack trial.

## Independent counter experiment

[Control harness](../../tests/media/control-trial.ts) → one read-only primary snapshot of both parties and owner → one immutable lifetime over a private pipe → separate [Darwin worker and observer](../../tests/media/counter_probe.py). Only connected 127.0.0.1 UDP sockets. No runtime issuer. The observer sends four-byte sequence numbers about every 20 ms without catch-up. Worker checks both admission to its eight-entry queue and removal before echo, including one delayed repair marker per five inputs. Overflow sheds work. Stop purges queued descriptors. Repeats can never renew this generation. Only relative timing and counts retained.

Anchor before the DB round trip. Cutoff = anchor + min(10,000 ms, earliest applicable limit − validation time) − 3 ms for SQL precision, mapping and assumed drift (1 ms each). This spends the full round trip without assuming path symmetry. Reject uncertainty above 250 ms. Stop another 50 ms early as a probe precaution only. [Continuous time](https://developer.apple.com/documentation/kernel/1646199-mach_continuous_time) includes sleep. Bracket [XNU monotonic receive stamps](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/netinet/ip_input.c#L3202-L3211) with paired absolute/continuous samples. Reject >1 ms bracket or shift. The maximum observed bracket/shift was 0.962292/0.955250 ms. Worst validation uncertainty was 72.300 ms rounded up. Physical drift, machine sleep and independent clocks remain open.

Each send lies between the observer's stimulus and the corresponding kernel receipt mapped conservatively with 1 ms padding. Fail on ambiguous or missing emission evidence, duplicate echo or upper bound at/after cutoff. Receiver scheduling and playback are separate. No playback occurred. One run per fault, milliseconds relative to anchor.

| Case | Offered / emitted (repair included) | Purged / peak queue | DB round trip | Removal acknowledged | Last emission bracket | Conservative cutoff |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Healthy stop | 54 / 3 (1) | 0 / 2 | 69.30 | 128.49 | 90.79–117.12 | 9997 |
| Stop withheld | 607 / 495 (83) | 1 / 3 | 10.42 | 122.04 | 9905.49–9932.12 | 9997 |
| Worker frozen | 595 / 96 (16) | 1 / 3 | 2.15 | 120.03 | 1947.27–1973.81 | 9997 |
| Earlier sender session | 154 / 85 (14) | 2 / 3 | 5.43 | — | 1725.93–1752.60 | 1819 |
| Earlier receiver device | 155 / 144 (24) | 1 / 3 | 2.96 | — | 2914.32–2940.52 | 2995 |

All 823 worker sends accounted for, including 138 repair markers. Long fault runs offered 40.5 and 39.7 stimuli/s over 15 s including drain. Removal requested around +100 ms. Acknowledgement includes subsequent denial reads, so it cannot measure commit time precisely. Fault cases withheld stops from bootstrap, sent repeated validation markers at +9 s and replayed after primary denial at +12 s. Worker suspended +2013.12 to +12001.73 ms. No observed post-resume echo. This isolates the control path by omission. It does not crash an SFU or simulate actual RTP repair. Short cases used an aging two-second session window and a three-second device limit. Stale and current snapshots denied after withdrawal/expiry. Room limits, delayed renewal timestamps, clock regression and ±1 ms boundaries also ran in the [offline oracle](../../tests/media-preflight.test.ts).

## Burst reproduction

Same eight occupants on one root. Zero arrival spacing, rotating seeds 17/41/73, five batches each with 200 ms pauses. Each ramp made 15/60/120 syncs, five driver calls each. Baseline used the unmodified harness. [Test dispatcher](../../tests/media/dispatch.ts) serializes per root, limits ordinary work to 31 outstanding and three checkouts, reserving one of each for stops. Stops precede renewals, mutations and reads. Reject overload explicitly, recheck the 100 ms limit through checkout and drain in-flight work. A terminal failure still requires reconciliation. No production traffic is routed here.

| Callers | Original → lane → repeat max dispatch ms | Repeat max arrival through guard by seed ms | Median / max repeat batch ms | Repeat buffered / busy / drained | Node CPU / max loop delay ms |
| --- | --- | --- | --- | --- | --- |
| 1 | 0.11 → 0.59 → 0.50 | 1.32 / 1.47 / 3.68 | 11.48 / 17.91 | 0 / 1 / 0 | 30 / 28.28 |
| 4 | 20.06 → 34.54 → 80.77 | 33.51 / 36.84 / 82.90 | 36.65 / 101.53 | 3 / 1 / 0 | 90 / 29.52 |
| 8 | 34.18 → 60.61 → 63.50 | 61.32 / 53.42 / 64.72 | 50.38 / 70.66 | 7 / 1 / 0 | 85 / 13.20 |

All three R1 ramps passed locally. Peak busy for four/eight fell from three to one. The 101.53 ms completed batch includes execution after dispatch. Worst checkout plus guard / whole command 15.32 / 63.84 ms. Forced blocking barrier 11.53 and 13.59 ms. These bound different operations and do not isolate lock wait. Max response 1,450 B. Repeat harness RSS 147,013,632 → 132,317,184 B including GC. Prefer the lane for protecting pool headroom in this experiment. Avoid rollout based on the slower and variable waits.

[Deterministic pressure tests](../../tests/media-dispatch.test.ts) offered 100/200/300 simultaneous renewals. The reserve denied 69/169/269 at saturation. Twenty drained 200 ms slots per four seconds reduced demand to 5/10/15 per slot. This assumes zero service time. Two and three full rooms still exceed the 160-watch cap by 40 and 140. At a simulated 120-descriptor keyframe burst and one service opportunity per 2 ms, reserving four of 64 slots and prioritizing speech served all 13 speech descriptors within 1 ms versus loss and >80 ms worst wait in FIFO. These results measure neither codec quality nor real renewal slack.

**Cost sensitivity.** [Typical 100-way full overlap](../infrastructure/MEDIA_CAPACITY.md) remains 66.989 GB SFU egress plus 28.291 GB relay output over 40 minutes. An extra full remote egress hop could add another 66.989 GB before encapsulation. In-process checks avoid that hop but consume CPU. At 60,375 events/s and 0.10 fixed core the 60% cap permits about 8.28 µs/event, falling to 6.70 µs at 111,885 events/s and 85% burst. No media slopes, billable usage or successful call costs measured.

## Reproduction and exit

Use the [guarded disposable procedure](../engineering/DATABASE_DEVELOPMENT.md), pinned Node 26.15.1 and pnpm 11.29.1. Preflight install, db-up test, db-test and verify on the intended volume. Use a fresh isolated trial with verified migrations. Run separately, stopping on any safety ambiguity.

```sh
TM_LAB_BURST=1 node --conditions=source --test tests/media/control-trial.ts
TM_LAB_COUNTERS=1 node --conditions=source --test tests/media/control-trial.ts
TM_LAB_COUNTERS=short node --conditions=source --test tests/media/control-trial.ts
```

- M1 8 GB, Python 3.14.7, PostgreSQL 18.7. Frozen offline install, `pnpm check` (100 unit including 24 media-related, 2 integration, production build) and `pnpm test:db` (100) passed. Zero skips. Additional opt-in subtests per final invocation 4/3/2 plus parents. Migrations 1–19, roles, restore and denial regressions passed. Audit zero advisories. No new packages. No new browser run or UI changes.
- Check 10.25 s, maximum reported RSS 518 MiB. Entry/runtime 76,209 B gzip and initial static 88,964 B unchanged. No checked server or trial markers in web output. Free space 15.106 → 15.087 GiB including other writers. Trial database 10,565,311 → 14,268,095 B across the regression suite. Stopped the owned trial, confirmed no matching workers and removed its 69 MiB directory. Development data untouched.
- **Required before retry.** Obtain a reviewable unavoidable native guard with enforceable OS/relay residence or expiry, plus an authorized independently clocked egress observer and private relay fixture. Demonstrate [ADR-0010](../architecture/decisions/ADR-0010-media-authority.md) under actual blocked sends, power suspension, delayed renewals, repairs, alternate paths and receiver isolation. Separately qualify pool and root waits, revocation priority and ≥99% healthy renewals with ≥2 s slack under the [control gates](../architecture/MEDIA_ARCHITECTURE.md). Preserve R1/R2/I1 denial, consent and single-use binding. Media, encryption, profiles A–F and 100-person performance remain unverified.

## Manual staging inventory

Exclude the owner's existing `AGENTS.md` edits.

```text
PROGRESS.md
README.md
docs/architecture/MEDIA_ARCHITECTURE.md
docs/architecture/decisions/ADR-0010-media-authority.md
docs/engineering/DEPENDENCY_INVENTORY.md
docs/engineering/MEDIA_VALIDATION.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
tests/media-dispatch.test.ts
tests/media/control-trial.ts
tests/media/counter_probe.py
tests/media/dispatch.ts
```

Suggested commit `test(media): measure independent counter expiry and bound control bursts`
