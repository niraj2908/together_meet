# Zero-cost feasibility

Official pages checked 2026-12-18. [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) lists 1,000 GB per month shared across SFU and TURN, then USD 0.05/GB. Published inbound media is free. Same-provider TURN to SFU traffic avoids double charging. WebSocket adapter egress also shares the pool. Separate compute and storage charges can apply.

The [Stage 2.4 worksheet](MEDIA_CAPACITY.md) models individual publications, subscriptions, relay legs, packets, processor and memory costs. It refreshes the plan evidence below. Keep this simpler table for independent sensitivity checks.

## One 40-minute room

N includes the host. B is average aggregate received Mbps per endpoint including subscribed audio, video and shares. For 2,400 seconds, decimal GB = N × B × 2,400 / 8,000 = 0.3NB. Do not multiply again by the number of publishers. Participant minutes = 40N.

Each cell gives **GB used / GB remaining after one meeting / whole meetings per fresh month**. Last value is floor(1,000 / GB used). These optimistic ceilings assume no other usage, rounding or extra traffic.

| People | Minutes | 0.5 Mbps | 1 Mbps | 1.5 Mbps | 2 Mbps | 3 Mbps |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | 80 | 0.3 / 999.7 / 3333 | 0.6 / 999.4 / 1666 | 0.9 / 999.1 / 1111 | 1.2 / 998.8 / 833 | 1.8 / 998.2 / 555 |
| 5 | 200 | 0.75 / 999.25 / 1333 | 1.5 / 998.5 / 666 | 2.25 / 997.75 / 444 | 3 / 997 / 333 | 4.5 / 995.5 / 222 |
| 10 | 400 | 1.5 / 998.5 / 666 | 3 / 997 / 333 | 4.5 / 995.5 / 222 | 6 / 994 / 166 | 9 / 991 / 111 |
| 25 | 1000 | 3.75 / 996.25 / 266 | 7.5 / 992.5 / 133 | 11.25 / 988.75 / 88 | 15 / 985 / 66 | 22.5 / 977.5 / 44 |
| 50 | 2000 | 7.5 / 992.5 / 133 | 15 / 985 / 66 | 22.5 / 977.5 / 44 | 30 / 970 / 33 | 45 / 955 / 22 |
| 100 | 4000 | 15 / 985 / 66 | 30 / 970 / 33 | 45 / 955 / 22 | 60 / 940 / 16 | 90 / 910 / 11 |

## Sensitivity and limits

At 100 people and 2 Mbps the base estimate is 60 GB. A hypothetical 20% allowance for headers, retries and variability raises that to 72 GB, leaving 928 GB and at most 13 meetings. One extra receiving companion adds 40 endpoint minutes and 0.6 GB before overhead. A relay with separately metered upstream forwarding for 20 endpoints publishing 1 Mbps each adds 6 GB on that leg. Confirm actual routes and meter both directions where applicable. Do not add that leg again for an exempt path.

[Cloudflare limits](https://developers.cloudflare.com/realtime/sfu/platform/limits/) allow up to 64 tracks added per API request. Batch subscriptions and prioritize visible tiles. This says nothing about sustainable room size. [LiveKit Build](https://docs.livekit.io/deploy/admin/quotas-and-limits/) documents a hard free allowance and 100 concurrent participants across rooms including agents. Account for usage across the user’s free projects. At 100 people a separate companion or overlapping reconnect can exceed the cap. Spare slots for the six rows are 98, 95, 90, 75, 50 and 0 with no other connections. The [updated worksheet](MEDIA_CAPACITY.md) checks monthly transport minutes and downstream bytes. Do not infer a meeting count from concurrency alone. For limits M minutes and G decimal GB take the smaller whole count from M/(40N) and G/(0.3NB).

Concurrency measures simultaneous connections. Room caps apply within one room. Minutes accumulate across sessions and bytes depend on subscriptions. Only measured trials establish usable audio and video under real network and device conditions.

## Spending controls

Keep hosted credentials absent by default. Require verified hard zero-overage enforcement and commercial eligibility before activation. Reject metered plans without enforceable caps even if estimates fit. Inventory TURN, signaling, database, backups, file delivery, email, domain, logs, CI, model downloads, inference and abuse exposure separately.

Reserve worst-case bytes, minutes and slots atomically before issuance using enforced bitrate and time bounds. Count concurrent rooms, reconnect overlap and outstanding credentials. Alert at 50% and 75%, freeze new sessions at 80% or stale telemetry, and stop issuance and terminate traffic before reserves expire. Reconcile against provider meters and test the kill switch with synthetic quotas. Alerts alone cannot guarantee zero spend.
