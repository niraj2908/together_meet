# Stage 2.5D-2B · Breakout rooms and participant isolation

Local control-plane evidence on `a1f047b`, 2026-12-28. ₹0 additional spending. No dependency, service, deployment, billing or development data changes.

## Decision and limits

A verified owner can manage up to 20 named groups, assign or redistribute individuals, distribute unassigned attendees, recall people and close one or all rooms. Guests and registered attendees explicitly enter or return. The [single root membership](../architecture/DATABASE_SCHEMA.md) avoids separate admissions and duplicate seats. A pending assignment immediately removes access to the old roster. The host has an overview. Co-hosts remain main-room moderators. Ordinary unverified local accounts retain restricted hosting. Follow the [lifecycle](../architecture/MEETING_LIFECYCLE.md) and [authorization matrix](../security/AUTHORIZATION_MATRIX.md).

[Migration 0015](../../apps/api/migrations/0015_breakouts.sql) reuses the current account, device and root locks. The guarded control function checks authority and sweeps before a change, then rechecks and returns a fresh projection. Concurrent mutations with the same revision cannot both apply. Lost replies trigger synchronization. [One watch](../architecture/decisions/ADR-0008-meeting-updates.md) avoids new polling and returns only the current scope. All operations retain the 40-minute deadline and 100-person ceiling including host. A 50-person deployment remains a proposed pilot only.

## Evidence

- Offline frozen install, `pnpm check`, dependency audit and whitespace checks passed. TypeScript, Biome, 73 unit and 2 integration results, production build. Audit returned zero advisories. No server-only markers in the built web assets checked.
- PostgreSQL 18.7 on the isolated trial. 14 baseline migrations verified before the upgrade. Final clean rebuild, concurrent migration, drift, restart, restricted restore and `pnpm db:verify test` passed through 0015 with five runtime and twenty issuer grants. `pnpm test:db` passed 85 results including the parent, for **160 total**, zero failed or skipped. See [concurrency cases](../../tests/database/breakouts.ts) and [capacity test](../../tests/database/control.ts).
- The first combined run exposed shared anonymous quotas and backup fixture counts. Breakout fixtures now follow the restore drill. A separate same-millisecond login made a pre-expiry check precede the session clock. The test anchors both samples to a backdated synthetic session. Existing limits, assertions and runtime clocks are unchanged.

### Synthetic organizer workflows

[Chrome harness](../../tests/browser/breakouts.ts), one verified organizer and four signed-in attendees. Each row is one final automated sample from an admitted shared roster. Commands count submitted organizer breakout requests, excluding typing, selections, confirmation clicks, participant actions and initial admission. Times include scripted waits. Organizer simulation used 4× CPU slowdown, 100 ms network latency and 100,000/40,000 B/s down/up.

| Exercise | Organizer commands | Setup | Observed completion |
| --- | ---: | ---: | --- |
| Recruitment simulation | 6 | 1.24 s | 3.14 s through checking two separate pairs after explicit entry |
| Classroom simulation | 4 | 0.54 s | 2.92 s through distribution, entry, close-all and return of all four to main |

No unexpected workflow failures or foreign panel names or members observed in the four checked panel views. One deliberate attendee outage recovered through reconnect and reload in 4.13 s. Separate ownership smoke passed. Tested 320–1440 CSS pixels, theme switching, keyboard submission, focus, offline recovery and private session storage checks. The bulk action reduced individual assignments. This does not establish customer demand or human task times.

### Local costs

- Single observations including database round trip. Assignment 3.98 ms, blocked conflicting move 6.79 ms, distribution at 100 seats 10.98 ms. Ninety-nine assignments split 50/49. The next admission returned `capacity_full`. One measured application SQL call for distribution, excluding transaction setup, identity guard and cleanup. Internal PostgreSQL work scales with roster size. Runtime pool cap four, zero busy at test completion.
- Serialized snapshot samples were 554 B for a lone group member and 19,563 B for the full organizer view including a waiter. Assignment added 1,584 B of summed member and room row sizes, excluding indexes, WAL and dead tuples. Database size moved from 9,606,847 B at baseline to 17,233,599 B after the mixed regression workload, including earlier rehearsals.
- [Bundle comparison](../engineering/PERFORMANCE_BUDGETS.md) uses Node gzip on individual files. Entry 75,765 → 75,766 B, initial static 88,319 → 88,487 B and lazy meetings 10,206 → 12,068 B. `pnpm check` took 9.82 s and reported 495,091,712 B maximum RSS via `time -l`. Volume availability was 15,281,632 KiB initially and 15,238,232 KiB after trial cleanup. Operation guards passed. The two owned trial directories, including one failed sandbox initialization, were removed after checking for open files. Browser profiles and listeners stopped.

## Release gates

**High.** People can see the shared main roster before assignment and after return. Use separate parent meetings when even that contact is confidential. A host can misassign users. Previously delivered information and in-flight responses cannot be recalled. There is no media, key rotation, recruitment-record access or proof of encrypted isolation here. Future issuers must fence both sender and recipient by current child and revision before enabling delivery.

**Medium.** Measure correlated watch wakeups, timing leakage, hard session and host cutoffs, distributed invalidation, actual 100-person attendance, physical devices, assistive technologies and cross-browser behavior. Validate the group bound and workflow with users before rollout. See the [remaining roadmap](../roadmap/IMPLEMENTATION_ROADMAP.md).

## Manual staging inventory

Only these 32 paths belong to the stage. Preserve the existing local agent instructions separately.

```text
PROGRESS.md
README.md
apps/api/migrations/0015_breakouts.sql
apps/api/src/auth.ts
apps/api/src/database/control.ts
apps/web/src/breakouts.tsx
apps/web/src/live.ts
apps/web/src/meetings.css
apps/web/src/participants.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/architecture/decisions/ADR-0008-meeting-updates.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5D_2B_BREAKOUT_ROOMS.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/THREAT_MODEL.md
packages/contracts/src/control.ts
tests/browser/breakouts.ts
tests/browser/transfer.ts
tests/browser/verification.ts
tests/control.test.ts
tests/database/breakouts.ts
tests/database/control.ts
tests/database/lifecycle.ts
tests/database/trial.test.ts
tools/database.ts
```
