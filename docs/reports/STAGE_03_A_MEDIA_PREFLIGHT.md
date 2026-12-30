# Stage 3A · Isolated WebRTC and SFU preflight

**NO-GO for the next media stage or adoption.** 2026-12-30, baseline `db5f715`, hosted Foundation checks successful. The owner explicitly allowed a local, synthetic, ₹0 Stage 3A exception to the [Stage 2 hold](STAGE_02_5F_ENGINEERING_AUDIT.md). It excludes public exposure, real data, personal capture, external media services, billing and deployment. It preserves all production gates and the mandatory safety stops. No Stage 3B clearance.

## Why transmission stopped

The source review failed the [independent enforcement gate](../architecture/decisions/ADR-0010-media-authority.md) before worker startup. The [pinned package review](../engineering/DEPENDENCY_INVENTORY.md) verified the tarball without executing it. In mediasoup 3.40.0 the [worker transport](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/RTC/Transport.cpp#L3153-L3303) feeds [WebRTC send](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/RTC/WebRtcTransport.cpp#L787-L832) and the selected tuple. Both [UDP](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/handles/UdpSocketHandle.cpp#L164-L224) and [TCP](https://github.com/versatica/mediasoup/blob/3.40.0/worker/src/handles/TcpConnectionHandle.cpp#L288-L366) may defer writes to libuv. No demonstrated generation-specific, primary-time deadline check covers deferred writes and the subsequent OS queues. [ICE consent](https://mediasoup.org/documentation/v3/mediasoup/api/#WebRtcTransportOptions) cannot attest that the application still authorizes both parties.

The local process had no readable BPF device or separately calibrated last-egress observer. No system privileges were changed. No installed turnserver was found on PATH. A JS timer, peer arrival, worker kill or address filter cannot establish pre-deadline egress during suspension or isolate a track on a shared encrypted transport. **Unobservable cutoff is itself a stop condition.** This is a missing proof, with no observation of actual stale forwarding.

| Requirement | Disposition |
| --- | --- |
| Integrity, existing regressions, budgets and policy boundaries | Passed local checks below. No new packages, migrations or application entry points |
| Admission, revocation and control scopes | Exercised committed PostgreSQL state and browser controls. No media permission issued |
| Simultaneous load | Failed the eight-caller burst. Smaller, staggered load passed. Full qualification open |
| Worker, synthetic transmission, receipt, key isolation and forced relay | Blocked. Zero SFU runs and zero media samples. No mesh fallback |
| Network cells A–F, quality, recovery and cost calibration | Arithmetic only. No RTP traffic, joins, first frames, latency, gaps, loss, jitter, RTT, freezes, resolution, CPU/event slope or encryption claim |

## Reproduction and evidence

Use the pinned runtime, offline frozen install and [fresh disposable trial procedure](../engineering/DATABASE_DEVELOPMENT.md) with `TM_DB_TEST=isolated` and a new `TM_DB_TRIAL`. Never point these tests at development. Run sequentially, stop on a failed safety check and drain before a separate reduced trial.

1. Run `pnpm resources:check verify`, `pnpm check` and `pnpm audit`. For database work preflight `db-up test` and `db-test` via `pnpm resources:check`, then `pnpm db:up test`, `pnpm db:migrate test`, `pnpm test:db` and `pnpm db:verify test`.
2. Run `node --conditions=source --test tests/media/control-trial.ts`. Default eight-client spacing is 25 ms. `TM_LAB_BURST=1` requests the original simultaneous arrival pattern for an explicit overload retest. A 100 ms optional queue miss fails the run. Never count a staggered result as burst clearance.
3. With `pnpm resources:check browser`, run `node --conditions=source tests/browser/verification.ts --control-only --transfer` then replace `--transfer` with `--breakouts`. Stop with `pnpm db:down test`. Preserve unrelated evidence.

**Topology.** Isolated Chrome contexts → loopback Fastify → restricted runtime pool → PostgreSQL 18.7. The [control probe](../../tests/media/control-trial.ts) uses real meeting commands and a separate read-only test observer under the disposable operator. A single statement compares both session/guest bindings, active root, owner presence, device epochs, removal, membership revisions, child scope and earlier expiry. It reads committed snapshots, neither grants access nor changes contact. Operator privileges are unsuitable for production issuance. Atomic consumption and concurrent forwarding authorization remain open.

- [Offline traces](../../tests/media-preflight.test.ts) use seeds 17, 41 and 73 for resource sizes, time offsets, queue tails and payload lengths. Tested −1/equality/+1 on storage, capacity, meeting/reconnect cutoffs, synthetic 3 s bind, 30 s consume, earlier 2/3 s limits and 10 s validation lifetime. The [oracle](../../tests/media/lease.ts) rejects replay, expired generation, clock reversal, lost continuity, uncertainty above 250 ms and unbounded tails. It checks enqueue and dequeue, including repair descriptors, with 80/120 ms residence targets, 64 descriptors and 256 KiB. Simulated stop purges the queue. A separately renewed route survives. These are expected decisions, never packet evidence.
- Direction replays exercised loss, speech gap, absent samples, explicit stop, separate ceilings, 4 s cooldown and 20 s recovery. The [worksheet](../../tests/media/model.ts) prices 1/2/3/4/5/10/99 remote voices. Cell D offers only 35.2/60.8 kbit/s after reserves, below 64.4 for even one conservative 16 kbit/s source. Plan honest control-only degradation. Cell E weak receive fits two 73.6 kbit/s sources before video. No codec or congestion-controller result.
- **86 unit + 2 integration + 100 database = 188 passing**, zero skipped on final runs. Separate trial passed four subtests and their parent. Migrations 1–19 and roles verified. Guest waiting, rejection, admission, cross-binding denial, assignment, reconnect, removal, handoff, former-owner logout, session expiry, unavailable reader and closure exercised. Five synthetic guest request → connect → leave cycles took 36/35/35/35/35 ms including checks. Seat count returned to one, stale pairs denied. Historical 100-seat limit preserved. Distribution test 10.54 ms and 19,650 B snapshot.
- The first Chrome instrumentation run failed its ready assertion. Enabling page events before injection and checking installation on navigation resolved it. Final transfer and breakout runs each reported six document guard installations. 159 and 191 observed requests, zero foreign destinations, WebSockets or capture/peer attempts. Guards cover attached test pages, not OS packet isolation. Fourfold CPU slowdown, a frozen guest, offline recovery, constrained HTTP, keyboard, themes and 320–1440 px exercised. Admission 718 ms, wake to removal 777 ms, reconnect to visible offer 78 ms. Panel separation 3.13 s, classroom distribution through return 2.83 s. Synthetic, no human demand inference.

## Control pressure and operating cost

One root, eight synthetic occupants. One, four and eight lightweight Node callers, three seed orderings × five batches, 200 ms pause between batches. At most three concurrent transactions reserve one runtime slot. First simultaneous eight-caller ramp breached the queue deadline and stopped before completing its samples. Keep that miss as a failure. Separate final run below. Times in ms, descriptive only.

| Callers / spacing | Reads | Median / worst batch | Max dispatch delay | Max checkout + guard | Max whole SQL command | Peak busy / drained | Node CPU ms / max loop delay ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 / 0 | 15 | 12.83 / 19.58 | 0.07 | 1.01 | 17.11 | 1 / 0 | 26 / 15.04 |
| 4 / 0 | 60 | 29.64 / 36.99 | 18.21 | 17.31 | 29.64 | 3 / 0 | 101 / 15.55 |
| 8 / 25 | 120 | 182.93 / 184.74 | 2.46 | 1.26 | 19.20 | 1 / 0 | 105 / 13.38 |

195 sync transactions × five driver calls in the successful path (begin, guard, control, commit, discard). Largest JSON 1,450 B. Checkout includes begin and guard. SQL duration bounds root waiting from above. Batch includes spacing. One-second busy samples peaked at one. Harness RSS 167,133,184 → 138,559,488 B across cohorts, including GC. No leak or percentile qualification inferred.

[Modeled demand](../architecture/MEDIA_ARCHITECTURE.md) at 100 people per room for 1/2/3 rooms gives 33.3/66.7/100 quiet reads/s, 25/50/75 additional individual lease decisions/s and 120/240/360 reconnect transactions/s with resume. Waiters exceed 160 by 0/40/140. Keep excess placement closed. Never equate pacing ordinary reads with prompt revocation. The [cost sensitivity](../infrastructure/MEDIA_CAPACITY.md) retains hypothetical slopes and a full 40-minute overlap assumption. Local spend ₹0. Real cost per successful workflow is unknown.

**Resources.** M1 8 GB, Node 26.15.1 and pnpm 11.29.1. Frozen install already current. Audit found zero advisories. Type, lint, formatting, import tests and production build passed. `pnpm check` 10.48 s, maximum reported RSS 503 MiB. Entry plus runtime 76,209 B gzip and initial static 88,964 B, both unchanged. No candidate or checked server markers in browser output. Volume free 15.168 → 15.108 GiB including other writers. Isolated database 7,829,183 → 16,832,191 B across all fixtures. Stopped and removed only the owned trial. Chrome profiles closed by the harness, neither test listener remained.

## Conditions for reconsideration

1. Demonstrate a reviewed unavoidable guard independent of JS. Bind both parties and every generation to the earlier deadline. Prove a finite worst downstream residence or deny. Include paused worker restart, repair history, TCP and final relay send. Supply an authorized independently clocked egress observer, bounded isolation and authenticated private relay fixture. Reject unobservable paths.
2. Resolve the control burst miss and separately instrument pool wait, root wait, priority, lease slack and stale-stop delivery. Meet the [control gates](../architecture/MEDIA_ARCHITECTURE.md) and repeat R1/R2/I1 denial. Require exact-origin, one-use binding and explicit source consent before any transport. Preserve the four-client pool.
3. Only after renewed clearance run the two-endpoint cutoff experiment, add an unaffected receiver, and execute the [fault matrix](../architecture/decisions/ADR-0010-media-authority.md). Require independent hardware/time evidence for exit. Then apply the [profile protocol](../engineering/MEDIA_VALIDATION.md) including both E directions, three 120 s trials per cell, five reopenings, physical mobile cohorts and statistical release floors. Preserve protected media and public release gates.

Suggested commit · `test(media): add isolated control and expiry preflight and record SFU safety stop`

## Exact manual staging inventory

```text
PROGRESS.md
README.md
docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md
docs/architecture/MEDIA_ARCHITECTURE.md
docs/architecture/decisions/ADR-0009-media-pilot.md
docs/architecture/decisions/ADR-0010-media-authority.md
docs/engineering/DEPENDENCY_INVENTORY.md
docs/engineering/MEDIA_VALIDATION.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/infrastructure/MEDIA_CAPACITY.md
docs/reports/STAGE_03_A_MEDIA_PREFLIGHT.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
tests/browser/verification.ts
tests/media-preflight.test.ts
tests/media/control-trial.ts
tests/media/lease.ts
tests/media/model.ts
```
