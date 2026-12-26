# Stage 2.5D-1 · Atomic meeting ownership transfer

2026-12-27 · Baseline `67527c3` · Local control plane

## Decision and behavior

Keep one owner on one PostgreSQL primary. The [participant panel](../../apps/web/src/participants.tsx) offers **Transfer ownership** beside an eligible co-host. Both parties need verified registered identities, live connected devices and a local password session issued less than five minutes ago. A recipient already owning an open room is ineligible. Restricted hosts, guests, ordinary participants and passkey or federated sessions cannot take this path. The host keeps control until the named recipient explicitly accepts.

[Control contracts](../../packages/contracts/src/control.ts) extend `POST /api/v1/meetings/control/` with four operations. All use the existing exact-origin, CSRF, session, rate, size and closed-body checks. Send room, room version, actor revision and request key. `transfer-offer` adds the target roster alias and expected revision. `transfer-cancel` is for the owner. `transfer-accept` and `transfer-decline` are for the recipient. These three responses require the exact offer ID. Only the two parties receive it, the peer alias and the deadline. The ID alone confers no authority.

[Migration 0014](../../apps/api/migrations/0014_host_transfer.sql) binds one pending offer to both parties and the room for at most 60 seconds. [Freshness and earlier cutoffs](../security/SESSION_SECURITY.md) apply on both sides. An absence, lock, invitation change, version mismatch or changed proof prevents acceptance. Cancel or decline retires the offer. No succession by timeout. A disconnected client disables actions and reconciles from [authorized watches](../architecture/decisions/ADR-0008-meeting-updates.md). A missed or delayed reply cannot restore a prior owner's rights.

The [transaction](../architecture/TRANSACTION_PROTOCOL.md) advances both device epochs, membership revisions and room version. The accepting owner alone manages invites and ends the room. The original room invitation remains usable to request entry. The client clears the former owner's copy and obsolete confirmations. Obsolete approvals and co-host offers cannot be exercised. Connected attendance, the immutable deadline, unrelated grants and the 100-person ceiling stay intact. The former host can leave independently. The original create key remains fenced until purge. Room handoff neither renews account sessions nor grants consent or workspace rights.

## Verification

| Check | Observed result |
| --- | --- |
| Local toolchain | Frozen offline installation, no dependency or lockfile changes. `pnpm audit` reported zero advisories |
| `pnpm check` | Strict types, Biome lint and format, 71 unit and 2 loopback integration tests, production build passed |
| Guarded `pnpm test:db` | PostgreSQL 18.7, 80 passed including the parent trial. Zero failures, cancellations or skips across all 153 runner results |
| Migration | Verified 13 prior migrations. Rollback rehearsal, isolated upgrade, concurrent rebuild, drift and restore trial, and final verification of all 14 passed. Five runtime and twenty issuer entry points. Direct helper and table access denied |
| [Database scenarios](../../tests/database/transfer.ts) | Full-room transfer and return, replay, quota, private projection, both proof types denied, requeued grant, exact expiry at deferred check, blocked acceptances, rollback, old-owner leave, logout, reset and deletion. Current-owner revocation still closes the room |
| [Browser](../../tests/browser/transfer.ts) | Two isolated synthetic password sign-ins, admission, co-host consent, decline, cancellation, simulated offline recovery, reload, Escape and Enter, role updates, former-host departure, new-owner lock and end. Reflow probes at 320, 390, 768, 1280 and 1440 px, theme toggle, same-origin and browser storage checks. Separate virtual CTAP2 regression passed |
| Delivery | Production assets scanned for server code, credentials and private path markers. The entry still defers the transfer UI |

The initial deletion-race harness used both operator connections before observation. Separating issuer and runtime clients allowed the operator to observe real blocking without changing pool limits. The keyboard test now sends Chrome's Enter text and checks submission on the network.

## Measurements

- Instrumented 12 consecutive alternating handoffs with two synthetic attendees. Measured elapsed repository calls on a warm local runtime pool. Minimum, median and maximum in milliseconds were 6.71 / 7.25 / 13.93 for offers and 7.44 / 7.84 / 8.24 for acceptance. Counted five client queries per command including begin, environment guard, one `tm.control` call, commit and discard. Internal SQL and HTTP watch traffic are separate.
- In the complete trial the three two-seat acceptances took 71.32, 9.06 and 10.71 ms. The first sample was slower for an undetermined reason. One 100-seat acceptance took 8.37 ms with two parties and 98 synthetic connected rows. These are local observations, insufficient for tail latency or media capacity claims.
- Two concurrent runtime clients out of four, zero checked out afterward. Blocked rollback and duplicate acceptance pairs took 37.33 and 5.65 ms. Eleven other conflicting commits took 4.88–8.08 ms including barrier observation. They covered cancellation, decline, either disconnect, lock, demotion, removal, handle renewal, ending, logout and deletion. Only committed authority survived.
- Node gzip comparison with the previous build. Entry JS 75,767 → 75,765 B, initial static 88,310 → 88,319 B, deferred meetings 9,399 → 10,206 B. No additional listener or frontend package for handoff.
- Operation checks passed with zero shortfall. Free storage on resume was 13,555,076 KiB and after cleanup 13,456,456 KiB. Volume free space includes unrelated activity. The test database measured 7,829,183 B initially and 15,349,439 B after all fixtures. Stopped and removed only the run-owned synthetic cluster (73,280 KiB allocated) and temporary Chrome profiles. No development migration, data reset, deployment or spending.

## Remaining gates

- **High before public use.** Real mailbox proof, incident handling, distributed revocation and independent media cutoff remain open. Only the local single-primary and control-plane paths were exercised.
- **Medium.** A new sign-in cannot silently replace a bound device. After five minutes, transfer is unavailable until a separately reviewed in-room reauthentication flow exists. Background suspension can still exceed the existing contact window. Validate failure recovery and load with many simultaneous co-hosts before expanding.
- **Coverage.** Synthetic Chrome checks do not establish physical mobile, cross-browser or assistive technology compatibility. Keep visual polish in the product-wide review.

## Manual staging inventory

33 paths. The existing local agent instructions are unchanged and excluded. Generated assets and local trial files are excluded.

```text
PROGRESS.md
README.md
apps/api/migrations/0014_host_transfer.sql
apps/api/src/database/control.ts
apps/web/src/live.ts
apps/web/src/meetings.css
apps/web/src/meetings.tsx
apps/web/src/participants.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/architecture/TRANSACTION_PROTOCOL.md
docs/architecture/decisions/ADR-0008-meeting-updates.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5D_1_HOST_TRANSFER.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
packages/contracts/src/control.ts
tests/browser/transfer.ts
tests/browser/verification.ts
tests/control.test.ts
tests/database/control.ts
tests/database/fixtures.ts
tests/database/transfer.ts
tests/database/trial.test.ts
tests/integration/workspace.test.ts
tools/database.ts
```

Suggested manual commit · `feat(meetings): transfer live ownership atomically to an accepting co-host`
