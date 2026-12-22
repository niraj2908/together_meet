# Stage 2.3B · Guest admission and moderation

## Scope and decisions

Based on `7e47c24`. The local host can start a meeting, share, approve one or many, decline, lock, remove and end. A registered attendee or guest can wait, withdraw, enter after approval, reconnect and leave. The roster represents authenticated **control presence**. There is no media, ownership transfer, email verification service or public deployment.

- [Migration 0008](../../apps/api/migrations/0008_guest_moderation.sql) extends existing rooms, shares, devices and memberships. Old links retain their original audience. New general invitations accept self-declared guest names. NFC, collapsed spaces, a 48-code-point maximum, controls and invisible format character rejection, isolated text rendering and explicit guest labels limit confusion. No email, raw IP history, device fingerprint, session token or invitation locator enters the participant projection.
- [Session rules](../security/SESSION_SECURITY.md) require a new 256-bit guest grant and the original pre-login context. Both use HttpOnly cookies with server-side digest checks. Only one active guest per context. A request key binds a label and locator to its receipt. A retry needs the existing grant. Terminal membership drops the name, preserves a denial record and cannot resume. [Bounded cleanup](../architecture/DATABASE_SCHEMA.md) depends on local maintenance.
- [Typed POST commands](../../packages/contracts/src/control.ts) under `/api/v1/meetings/control/` require same-origin JSON, synchronizer proof, closed schemas and at most 512 bytes. `guest` requests admission. `restore`, `sync` and `watch` read scoped state. `admit`, `all`, `reject`, `lock`, `unlock`, `remove`, `offer` and `demote` check current moderator powers. `accept` requires the invited target. `redeem`, `connect`, `disconnect`, `resume`, `stay`, `withdraw` and `leave` act on the caller. Creation, sharing and end retain the earlier routes.
- [Authorization](../security/AUTHORIZATION_MATRIX.md) uses account then device then room locks and fresh state under Read Committed. Guest creation shares the existing local abuse bucket and locks affected roots in order. Actor, target and room revisions fence stale decisions. Only verified registered hosts can offer delegation. Both sessions need sign-in within five minutes, and acceptance is bounded by 60 seconds, proof and meeting expiry. Demotion invalidates pending grants and stale moderation. Ordinary local signups remain unverified.
- [Lifecycle](../architecture/MEETING_LIFECYCLE.md) preserves the host seat, 100-person policy and immutable 40-minute limit. Waiting consumes no seats. Bulk approval examines up to 100 in deadline and alias order under one lock and reports partial outcomes. Redemption consumes the same reservation. Lock or host loss releases unredeemed holds without extending the original queue window.
- [ADR 0008](../architecture/decisions/ADR-0008-meeting-updates.md) selects bounded POST long polling. Missed wakes recover by fresh reads. The UI pauses control actions on transport loss, hides the stale roster and reconnects with jitter. Account settings can open above a running view. Background contact never resets account idle time. Explicit disconnect or 20 seconds of silence suspends presence. Grace ends by 60 seconds from the last successful contact. The server never promotes a replacement owner.

## Evidence

Local Apple Silicon, Node 26.15.1, pnpm 11.29.1 and PostgreSQL 18.7. No packages or lockfile changed. No additional cost. The hosted result for the baseline does not cover this working tree.

| Check | Observed result |
| --- | --- |
| `pnpm check` | Type checking, Biome lint, formatting, 47 unit tests, two loopback integration tests and production build passed |
| Guarded `pnpm test:db` | 42 tests passed including the parent trial, zero failures or skips. Rollback clock fixtures covered hold, first connection, requeue, contact and deadline equality. A legacy restart fixture needed a synthetic identity for control restoration. The restored authorization check stayed intact |
| Concurrency | Independent connections contended for seat 100, held and rolled back reservations, raced lock, removal, end and logout against competing commands. Final-seat and rollback waits were 8.3 and 5.1 ms in one run. The prior 12 alternating trials also passed |
| Recovery and grants | Offline access failed closed. Restart, restricted backup and restore, migration history and drift checks passed. Isolated `db:verify test` confirmed eight migrations and restricted rights. Verified development history through 0007 before applying 0008 in 105 ms. `db:verify dev` passed in 43 ms. Account, credential, email, session, room, member and share totals matched before and after |
| Delivery | Bounded waits tested duplicate notifications, room isolation, abort, limits and shutdown. Scoped reads rejected forged proof, stale authority and cross-room access. At 1, 4 and 8 concurrent Fastify reads, single batches took 2.7, 17.0 and 17.7 ms. Combined test process RSS changed by +49,152 B. The runtime pool remains four. No client held while waiting |
| Dependency and build | Frozen installation reused existing packages. `pnpm audit` reported zero advisories. Bundle scan found no server imports, private configuration or credentials. [Cold delivery measurements](../engineering/PERFORMANCE_BUDGETS.md) remain within targets |

Chrome 159 ran with three isolated contexts on loopback. A restricted host saw a guest and a registered request without refresh. Guest approval to control presence took 247 ms. The registered request was declined, blocked while locked and admitted after unlock. The guest went offline until the host observed lost contact, reconnected, then lost access on removal. Other views converged on closure. An additional meeting used test-only verified identities to exercise Hindi input, bulk approval, offer, acceptance, co-host lock, demotion and voluntary leave.

One run sampled 93 and 84 ms from request clicks to host observation, 84 ms for rejection and 84 ms for removal, including automation overhead and 80 ms observation intervals. There were 208 browser requests including reloads, 88 control requests and 41 watches. Zero further control requests during 6.8 seconds after terminal states. Only loopback traffic was observed. No page exceptions or application storage entries. Throughput at production load remains unmeasured.

The operation-aware checks admitted the work. The filesystem reported 15.55 GiB available before work and 12.98 GiB after cleanup. Checkout allocation went from 1,078,916 to 1,080,168 KiB (+1,252 KiB), including 1,012 KiB of new screenshot evidence. The larger change in volume-wide free space is unexplained by the checkout. No personal storage was examined or cleared. The disposable trial occupied 69,900 KiB before removal. Its server was stopped and the ownership-checked trial, browser profile and harness were removed. The review listener and profile processes were absent. The existing development cluster was left running.

Local link checks resolved 362 internal links in 58 Markdown files. The TypeScript import scan found no cycles. Git whitespace and untracked-file checks passed. No Git writes were performed.

Reviewed 13 masked or secret-free screenshots in ignored `.cache/moderation-review/`. Checks covered 320×650, 390×844, 768×1024, 1280×720 and 1440×900, light and dark, keyboard confirmation dismissal, restricted clipboard fallback, reduced motion, tab switching, settings navigation, refresh, simulated 4× CPU slowdown and constrained networking. Corrected dark text contrast, laptop overflow and the mobile offline notice. No physical low-end device, screen-reader certification or media capacity testing.

## Remaining risks

- **High before public use.** Loopback-only transport, process-local quotas, CSRF state and wakeups. No production identity proof or distributed abuse controls. A new anonymous context can evade prior removal. A label proves no identity.
- **Medium.** Timeouts, suspended tabs and overloaded fan-out can exceed grace. Room activity may be inferred from notification timing. A missed local invalidation can take a watch timeout plus retry to become visible. PostgreSQL rechecks actual permissions on each operation. Purge requires an operator. Test real devices, shared-network quotas and sustained load before expansion.
- **Local limits.** Guest creation allows six attempts per caller and 120 aggregate per minute, four successful guest entries per anchor in ten minutes, plus the shared lookup failure policy. Control reads allow 120 per caller and 3,000 aggregate per minute. Actions allow 60 and 600 respectively. Sessions can expire before the meeting. A lost original grant cannot be recovered from a link.

## Manual staging inventory

Only these 33 files belong to this change. Exclude local clusters, build output, credentials, test harnesses and screenshots. All Git writes remain with the human maintainer.

```text
PROGRESS.md
README.md
apps/api/migrations/0008_guest_moderation.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/control.ts
apps/api/src/updates.ts
apps/web/src/account.tsx
apps/web/src/live.ts
apps/web/src/meetings.css
apps/web/src/meetings.tsx
apps/web/src/participants.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/architecture/decisions/ADR-0008-meeting-updates.md
docs/architecture/decisions/README.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
packages/contracts/src/control.ts
packages/contracts/src/index.ts
tests/control.test.ts
tests/database/control.ts
tests/database/trial.test.ts
tools/database.ts
tools/dev.ts
```
