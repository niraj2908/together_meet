# Stage 2.5F · Independent engineering audit

2026-12-30 · Local review of `db03621` and the corrections below. **Conditional GO for a separately approved isolated experiment. NO-GO for public production.** No stage transition, provider activation, real credentials, development migration or spend. The existing human edit to AGENTS.md is excluded. Its older assistance wording conflicts with the owner exclusion. Remote control remains out of scope.

## Traceability

[Requirements](../product/FEATURE_MATRIX.md) and [acceptance gates](../product/ACCEPTANCE_CRITERIA.md) assessed against source, denial tests and fresh local runs. “Local” describes the exercised cases only.

| Gate | Evidence and completion | Open prerequisite |
| --- | --- | --- |
| I1 · local | Password, device/global revocation, fresh proof, deletion, reset, session rotation and suspended clients exercised. Account sessions and room devices remain separate. | Independent deletion journal, reliable purging and multi-process invalidation |
| I1 · partial | Offline verification/recovery, synthetic Google and GitHub login, explicit binding, virtual discoverable passkeys and stale denial passed. GitHub fresh linking stays blocked. | Real mailbox proof and reclaim, provider qualification, HTTPS RP, physical/synced credentials, organization identity and [ADR 0007](../architecture/decisions/ADR-0007-authentication-strategy.md) decision |
| R1 · local | Restricted creator and guest separation, verified scheduling, DST, templates, scoped code/link replacement, targeted denial and local QR decode. 12 contested final-seat waits with alternating winners. | Shared abuse control, delivery, independent time-zone compatibility and durable planner recovery |
| R2 · local | Waiting, moderation, lock, withdrawal, guest removal, accepted co-host handoff, old-owner denial, breakout movement and roster isolation. Controlled time covers the immutable 40-minute limit and contact cutoffs. | Elapsed mobile suspension, multi-process fan-out, independent revocation under faults |
| R3/R6 and E1 · partial or future | Local device lifecycle tests and control reconnection only. The 100-person ceiling includes the host. | Physical devices, protected media, consent, relay and load qualification. No media capacity result |

## Findings and fixes

- **High release risk, open.** [Watch delivery](../architecture/decisions/ADR-0008-meeting-updates.md) is process-local. A quiet six-second watch performs two authorized reads and holds no client while waiting. One full room implies about 33.3 control transactions/s. Two or three full rooms exceed the 160 waiter cap by 40 or 140 before extra tabs. Simultaneous wakes can exceed 32 executing checks. Model from [control demand](../architecture/MEDIA_ARCHITECTURE.md), no multi-room throughput claim. Do not raise pools or rely on wakeups for media revocation.
- **High release risk, open.** Logical recovery trials test exclusions, fences and role replay on one machine. A stale backup plus loss of current deletion evidence, real delivery failure or a partitioned issuer still needs independent recovery drills. Keep real accounts off this path.
- **Medium, fixed.** A prior unobserved room kept its unique owner slot. Launch returned occupied even at 60,000 ms since contact. Co-host transfer also stayed unavailable after the old room expired. Both failed in PostgreSQL before correction. [0018](../../apps/api/migrations/0018_launch_reconciliation.sql) rechecks after a guarded observation. [0019](../../apps/api/migrations/0019_cohost_reconciliation.sql) reconciles on the co-host's own contact. Both skip a busy second root. Tests cover 59,999 ms denial, equality, competing lock returning stale, single active root, live-owner denial, a new offer and rollback. A busy slot can require another sync.
- **Medium defensive gap, fixed.** The shared decoder accepted private metadata on waiting projections. Reject attendance-only presence and lock flags, misplaced offers and owner-only code cutoffs in snapshots and updates. The SQL projection already filtered these fields. No actual unauthorized roster disclosure observed.
- **Low, fixed.** Fastify repeated JSON path lists and inferred caps from URLs separately from route declarations. Routes now own the parser field allowance and byte limit. Unknown routes and health bodies fail closed. Loopback tests cover oversized control, meeting and planner requests. No origin or CSRF relaxation.

The [import test](../../tests/boundaries.test.ts) passed. A separate static runtime graph found 57 source modules, 120 edges and zero cycles. Browser, contracts, domain and persistence remain separable. Long route registration and layered SQL wrappers increase review cost. Keep one checked-out client per transaction, bounded retries only for definitive aborts, and reconcile unknown commit by operation key. No broad module split justified by this run.

## Evidence and business impact

- M1 8 GB, Node 26.15.1, pnpm 11.29.1, PostgreSQL 18.7. Offline frozen install reused packages. `pnpm check` passed type, lint, format, import, **76 unit + 2 integration** and build in 10.17 s, maximum reported RSS 520.3 MiB. `pnpm test:db` **100 passed** in 34.88 s. **178 total**, zero failed or skipped. The additional contention assertion passed separately after the suite, with type and Biome checks. `pnpm audit` reported zero advisories. Checked 750 internal references across 78 Markdown files, Git whitespace, new files and the unchanged AGENTS.md checksum.
- Guarded trial migrated 17 → 18 → 19, also exercised clean rebuild, concurrent migration, drift, denial, restart and restricted restore. `pnpm db:verify test` confirmed 19, six runtime and 21 issuer functions, no application table privileges. Restart 149 ms, archive 11,220 B, rebuild/restore 926 ms. No hosted CI rerun. Trial stopped and removed. About 72.6 MiB allocated before teardown. Volume free 15.206 → 15.148 GiB including unrelated system fluctuations.
- Gzip baseline → final, bytes. Entry 75,974 → 75,977 plus unchanged runtime 232. Initial static sum 88,960 → 88,964. Deferred meeting JS 13,928 → 13,946 from stricter validation and chunk references. Planner 5,727 and QR 6,282 remain deferred. Below [targets](../engineering/PERFORMANCE_BUDGETS.md). Static sum excludes API and wire overhead. No tested server markers in production assets.
- Eight distinct connected identities, one root. After warm-up, five batches each with 1/4/8 concurrent syncs. Median batch 4.3/28.7/31.3 ms, worst 4.5/51.9/45.4 ms. Driver counted 25/100/200 calls including begin, guard, one function, commit and discard. Four clients maximum, four queued at peak, zero outstanding after each batch. Snapshots 1,357–1,464 B. Node RSS endpoints 106.4 → 100.6 MiB. Short probes cannot establish leak freedom. Separate 100-seat distribution 10.31 ms, snapshot 19,650 B.
- Five [Chrome runs](../engineering/TESTING_STRATEGY.md) with disposable contexts. External fixtures and virtual passkeys included cancellation and account lifecycle. Transfer covered keyboard focus, Escape, Enter, reload, sibling-tab renewal and offline recovery (81 ms to actionable offer after restoring connectivity). At 320 px and 4× CPU slowdown a Hindi guest reached connected controls in 686 ms from submit with scripted admission. Frozen during removal, the tab cleared the roster in 237 ms on resume, eight completed API requests through removal. Checked loopback destinations and empty web storage. Reflow checks across 320/390/768/1280/1440 px and theme switching. Manual assistive technology and physical background behavior remain open.
- Planner at 4× CPU, simulated 100 ms delay and 125/62.5 kB/s down/up completed recruiter and classroom segments in 2.05/0.99 s. 37 planner requests across the broader workflow including offline retry, QR, real start boundary and closure. Five-user panels took six organizer commands, 3.14 s through entry. Classroom distribution and return took four, 2.79 s total. These are scripted observations. Repeated individual assignments, manual status checks and recovering lost invitations add friction. Validate comprehension of self-declared guest labels and targeted sharing with organizers before optimizing. Monitor watch churn, password work, delivery/support costs and eventually relay traffic. ₹0 spent. No demand inference.

## Decision gates

1. **Isolated Stage 3A · CONDITIONAL GO.** Before starting, obtain explicit owner clearance against [remaining Stage 2 gates](../roadmap/IMPLEMENTATION_ROADMAP.md), record any narrowly scoped lab exception, pin and review one [candidate](../architecture/decisions/ADR-0009-media-pilot.md), verify license, resource headroom, synthetic-only network isolation and shutdown. Replay all development boundaries with three seeds at −1/0/+1 ms, preserve denial across R1/R2/I1 and qualify control load against [measurement gates](../engineering/MEDIA_VALIDATION.md). This audit covers only a subset. Start with two synthetic endpoints, then an unaffected receiver. Stop on unobservable cutoff, escaped traffic, stale forwarding, resource or consent failure. Require [independent enforcement](../architecture/decisions/ADR-0010-media-authority.md) within the earlier of 10 s from primary validation and every applicable deadline, including queued and relayed packets, before expansion.
2. **Public production · NO-GO.** Close every open identity, recovery, scheduling and shared-control item above. Require HTTPS deployment review, regional abuse limits, tested disaster recovery, monitored purge, authorization and privacy review, accessible physical-client testing, browser interoperability, independent forwarding and encryption evidence, failover and full release sample floors at 100 including host. Validate real customer workflows and sustainable operating limits before commercial claims.

## Exact manual staging inventory

```text
PROGRESS.md
README.md
apps/api/migrations/0018_launch_reconciliation.sql
apps/api/migrations/0019_cohost_reconciliation.sql
apps/api/src/app.ts
apps/api/src/auth.ts
docs/architecture/DATABASE_SCHEMA.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5F_ENGINEERING_AUDIT.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATABASE_ACCESS_CONTROL.md
packages/contracts/src/control.ts
tests/browser/transfer.ts
tests/control.test.ts
tests/database/auth.ts
tests/database/planner.ts
tests/database/transfer.ts
tools/database.ts
```
