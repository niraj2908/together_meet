# Stage 2.5E · Scheduling, templates and secure invitations

2026-12-29 · Local evidence on d891e40 · ₹0 additional spend

## What shipped

A verified organizer can book, inspect, move, cancel and start a meeting, manage templates and issue general or account-specific invitations. An advance link begins accepting requests at lobby opening. The schedule stays private. There is no email delivery. Ordinary unverified local signups still use restricted instant hosting.

[ADR-0011](../architecture/decisions/ADR-0011-scheduling.md) explains the single-root choice and bounds. [Migration 0017](../../apps/api/migrations/0017_planning.sql) keeps existing admission, ownership, renewal and breakout semantics. A scheduled meeting opens its lobby ten minutes early and starts in [scheduled time, scheduled time + 15 minutes). The active deadline is start + 40 minutes. The 100-person policy includes the host. Neither a booking nor an invitation reserves a seat.

[Contracts](../../packages/contracts/src/planner.ts) limit same-origin, CSRF-protected JSON POSTs to `/api/v1/meetings/plan/{action}`. Reads are `list` and `inspect`. Writes use a UUID key and an existing resource's version where applicable. Actions include `schedule/reschedule/cancel/launch`, `save/edit/delete` and `publish/target/code/unpublish`. Copying or applying templates creates independent drafts. Resolve an uncertain write from the latest state. Never replay a raw link. [Invitation rules](../security/SESSION_SECURITY.md) apply to QR and manual entry alike.

## Evidence

- Frozen offline installation and registry audit passed with zero reported advisories. Added only [qr 0.7.2](../engineering/DEPENDENCY_INVENTORY.md). Production inspection found the MIT notice and no tested server configuration, credential or decoder signatures.
- `pnpm check` passed type checks, Biome, 76 unit tests, two integration tests and production build. The dependency boundary permits the encoder only through its lazy component. Rechecked changed UI and browser files, types and build after the final locked-room guard.
- `pnpm test:db` passed 98 tests in 31.82 s on an isolated PostgreSQL 18.7 trial. All 17 migrations and role checks passed. Corrected a misplaced SQL block comment rejected by the migration guard and kept the guard intact. Concurrent create deduplicated, rollback preserved the booking, two competing launches produced one host, admission and breakout followed. Controlled clocks exercised lobby, start and code boundaries. Tested cross-owner, forwarded, guest, duplicate and revoked requests.
- [Chrome](../../tests/browser/planner.ts) used two synthetic signed-in contexts, 4× CPU slowdown, 100 ms simulated latency and 1/0.5 Mbps down/up. Checked 320, 390 and 768 CSS pixel widths, both themes, Enter, Escape, offline failure and refresh. The QR decoded from rendered pixels to the issued link. Observed same-origin resources with no queries, no readable cookies and empty local and session storage. Rescheduled, waited across a real minute boundary, launched, issued a live targeted link and ended the meeting.
- One automated recruiter path took 2.025 s from home through rendered QR. Six actions plus two text fields and a date/time preset. A separate recipient requested entry and cancellation ended waiting. One educator path took 0.996 s from the open planner to a classroom code. Six actions plus title and date/time preset. Counts include opening/selecting and submitting, exclude viewport changes and automation waits as actions. The complete host run recorded 37 planner requests including deliberate interruption and additional CRUD checks. No customer or physical-device evidence.

## Resources and outstanding gates

Five sequential synthetic samples averaged 11.55/0.94/2.39/1.95 ms for schedule/list/publish/code replacement including local transaction overhead. Duplicate creation took 7.0 ms wall time. Conflicting edit/cancel and launch barriers measured 5.6 and 9.18 ms. One planner call uses one parameterized function statement plus begin, guard, commit and discard on the existing four-client pool. A one-item agenda was 211 JSON bytes. Root, share, member and device tuples totaled 651 bytes, excluding receipts, indexes, page allocation and WAL.

[Production gzip](../engineering/PERFORMANCE_BUDGETS.md) measured 76,206 B initial JS and 88,960 B static. Check peak RSS was 489 MiB. Available filesystem space moved from 14.47 to 15.51 GiB including unrelated system fluctuations. The stopped trial occupied 74.4 MiB and was removed after ownership checks. Browser profile and listener closed. Development data and Git remained untouched.

**High before deployment.** Require genuine verified identities, delivery abuse protection, monitored expiry and restore-safe deletion. Revocation clears share lookup and target material. Exhausted shares still support pending retry checks and receipt digests can survive until closure. Missed bookings require observation or bounded maintenance to scrub metadata. The identity recovery export excludes planner data. **Medium.** Test independent scanners, physical mobile and assistive technology, tzdata drift and multi-process delivery before public use. No media or hosted capacity evidence.

## Manual staging inventory

Exclude the pre-existing `AGENTS.md` edit, local data and generated artifacts.

```text
PROGRESS.md
README.md
apps/api/migrations/0017_planning.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/planner.ts
apps/web/package.json
apps/web/public/qr-LICENSE.txt
apps/web/src/invitation-qr.tsx
apps/web/src/meetings.tsx
apps/web/src/planner.css
apps/web/src/planner.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/architecture/decisions/ADR-0011-scheduling.md
docs/architecture/decisions/README.md
docs/business/CUSTOMER_VALIDATION.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/DEPENDENCY_INVENTORY.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5E_SCHEDULING.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
packages/contracts/src/control.ts
packages/contracts/src/index.ts
packages/contracts/src/planner.ts
pnpm-lock.yaml
tests/boundaries.test.ts
tests/browser/planner.ts
tests/browser/transfer.ts
tests/browser/verification.ts
tests/database/planner.ts
tests/database/trial.test.ts
tests/planner.test.ts
tools/database.ts
```
