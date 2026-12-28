# Resource cost methodology

Use this worksheet to estimate the infrastructure required by a defined workload. It contains no service quotation. No public media capacity has been demonstrated. The [media worksheet](../infrastructure/MEDIA_CAPACITY.md) supplies packet-level assumptions. The [cost analysis](../infrastructure/COST_ANALYSIS.md) describes provider meters and spending controls.

## Choose the denominator first

| Measure | Definition |
| --- | --- |
| Room-minutes | Sum elapsed minutes from each host start to closure. The server caps each meeting at 40 minutes |
| Participant-minutes | Integral of distinct connected people per room over time, divided by 60 when sampling seconds. Count the host once. Exclude waiters and unused reservations |
| Endpoint-minutes | Sum authorized transport lifetimes, including companions and reconnect overlap according to provider rules |
| Peak concurrency | Maximum simultaneous rooms, endpoints and per-region resource demand measured over aligned intervals. Monthly users alone cannot determine the peak |
| Cost per meeting | Allocated service cost divided by completed rooms. Report failed attempts and their costs separately, and state whether they are included in the numerator |
| Cost per active organizer | Allocated cost divided by distinct authorized organizers with starts in the period. Host transfer does not create another start |

Use a consistent period and scope. Report a zero denominator as unavailable. Account only for a service the reviewer actually tested. A reservation consumes capacity before it produces participant-minutes.

## Convert traffic to cost

For a constant-rate interval of `t` seconds let `O` be aggregate SFU outbound Mbps and `T` aggregate TURN outbound Mbps. Compute the forwarded layers each receiver actually subscribes to. Add audio fan-out, protocol overhead, repair and any screen or data traffic once. Use decimal GB.

```text
SFU outbound GB  = Σ(O × t / 8,000)
TURN outbound GB = Σ(T × t / 8,000)
network cost     = Σ(billed units for each distinct leg × applicable regional rate)
compute cost     = Σ(provisioned worker hours × applicable worker rate)
service cost     = network + compute + databases + identity + storage + operations
                   + separately authorized processing, if any
cost per participant-minute = service cost / participant-minutes
```

Measure provider units independently. Include ingress only where charged and avoid double billing exempt internal routes. Reconcile allowance sharing, rounding, minimum charges, currency and taxes against the applicable terms. Include fixed control capacity, backups, idle and failover capacity, failed joins and abuse in the relevant cost category. Allocate shared costs once using a stated rule. Distinguish incremental usage from the cost of reserving another whole worker.

**Illustrative engineering check.** Assume one endpoint per person receiving 1 Mbps in aggregate, constant full overlap, and no separate relay or other charges. This is an unvalidated traffic input from the [simplified worksheet](../infrastructure/COST_ANALYSIS.md), independent of any subscription.

| Exercise | Room minutes | Participant-minutes | SFU outbound | Outbound per participant-minute |
| --- | ---: | ---: | ---: | ---: |
| Proposed 50-person pilot only | 40 | 2,000 | 15 GB | 7.5 MB |
| Required 100-person target including host | 40 | 4,000 | 30 GB | 7.5 MB |

If 20 people attend the first ten minutes and 30 attend the next ten, that interval contributes 500 participant-minutes and 3.75 GB under the same rate assumption. This is independent of the room's 40-minute maximum. Never infer full attendance from a meeting deadline or multiply aggregate receiver rates by the number of publishers again.

## Qualification before any hosted use

1. Compare voice-only, typical and mixed-capability workloads. Vary actual overlap, simultaneous starts, subscribed layers, relay concentration and repair traffic independently. Repeat with a lost placement and an enforced fallback.
2. Apply the [worker and transport budgets](../infrastructure/MEDIA_CAPACITY.md). Measure CPU per worker, both NIC directions, memory, queue delay and spare capacity. An average core count cannot prove that one busy room fits.
3. Reserve worst enforceable demand before issuance. Require a tested hard zero-overage cutoff, bounded cleanup and reconciliation on stale telemetry. A free allowance is insufficient evidence.
4. Publish repeatable workload definitions, measurement limits and safe aggregate observations. Keep projected rates separate from actual invoices. The proposed 50-person pilot cannot replace the [100-person acceptance gate](../product/ACCEPTANCE_CRITERIA.md).
