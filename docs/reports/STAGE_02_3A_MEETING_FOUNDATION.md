# Stage 2.3A · Local meeting foundation

Completed local review on 2026-12-22 from `97406c0` on main. The baseline’s hosted checks passed. This working tree has local evidence only. No publication, package additions or paid services.

## User journey and trust

The [homepage](../../apps/web/src/meetings.tsx) replaces the signed-in placeholder. It loads on demand, keeps the account and theme controls, and offers lobby creation or explicit entry requests. The original tide illustration is local SVG. The owner can share before or after starting. Reload restores authority through the server. Only the issuance response can reconstruct a link. Replacement revokes the old share and pending requests. Clipboard denial offers manual selection. Use separate browser profiles on this machine.

Registration still leaves email unverified. Login now uses the issuer’s existing profile lookup. Only the isolated database trial supplied verified owners. The [identity model](../architecture/IDENTITY_MODEL.md) separates an explicit restricted creator from a verified account owner. Account-backed hosting ends on sponsor revocation. A lost anonymous grant cannot be reconstructed, including if a creation response never arrives. Wait for lobby expiry. Authentication never admits an attendee.

## Local API

The [shared contract](../../packages/contracts/src/instant.ts) uses POST under `/api/v1/meetings/`. JSON bodies have at most two strings and a 512-byte limit. Every call passes existing loopback, exact origin, cookie and CSRF checks. Session-bound status POSTs can retire expired state. No meeting routes are enabled by the health-only production entry.

| Suffix | Input | Authorized result |
| --- | --- | --- |
| `create` or `restricted` | Random UUID v4 operation key | Create and open a lobby. Only first restricted issuance sets the separate browser grant |
| `home` or `state` | Empty object or public room reference respectively | Restore one live owner or pending view, or inspect that room within the caller’s scope |
| `start`, `end` | Room reference and decimal version | Start once, cancel before start, or end after start |
| `invite`, `revoke` | Room reference and decimal version | Issue or replace the single share, or invalidate it |
| `join` | Canonical locator and random UUID v4 key | Resolve and request in one transaction. Only personal pending state returns |
| `withdraw` | Room reference and membership version | Cancel that pending request |

Invalid or expired lookups share a generic failure. No roster, host secret, raw session, email or internal room UUID crosses these responses. Generic GET and HEAD at `/join` return no private preview. The browser strips the fragment synchronously before bootstrap and retains it through same-page signup and login. Only canonical local links and grouped or plain 12-character base32 codes are accepted. No submitted URL is fetched.

## Persistence and deadlines

[Migration 0007](../../apps/api/migrations/0007_instant_meetings.sql) extends the existing tables and restricts public rooms to `tm.instant`. The runtime retains zero direct application table grants. See [schema](../architecture/DATABASE_SCHEMA.md), [lifecycle](../architecture/MEETING_LIFECYCLE.md) and [limits](../security/SESSION_SECURITY.md). The API generates independent 24-byte references, a separate 60-bit alias and a 32-byte restricted credential. The public room reference is stored directly. Invitation, code and credential lookups use digests. Unique violations retry up to twice with fresh randomness. Creation keys and membership receipts fence retries. Version checks guard other writes.

Read Committed takes applicable quota, account, session, device and room locks before current reads and clock checks. The room starts within ten minutes, occupies one seat and receives an immutable 40-minute deadline. Earlier device, account, idle and control-contact limits still apply. A visible page polls every 20 seconds. Status checks never renew login. A minute without host contact closes an active room on observation. The restricted idle limit is ten minutes. Account idle and absolute limits remain 30 minutes and 12 hours. A device cannot gain more time from later account renewal.

Requests consume one use on a new waiting revision, expire within five minutes and reserve zero seats. Charging at request acceptance bounds reuse before moderation exists. Future redemption must recognize this charge. A deferred check rejects a delayed grant. Termination invalidates pending rights in the same transaction. [Bounded maintenance](../engineering/DATABASE_DEVELOPMENT.md) handles abandoned rooms and retention. No live room is part of account recovery exports.

## Verification

- Frozen installation reused the pinned local toolchain. `pnpm check` passed type checking, lint, formatting, 43 unit tests, two loopback integration tests and the on-disk production build. The last fixture-only edit also passed targeted type, lint and formatting checks. `pnpm audit --json` returned zero advisories.
- A dedicated PostgreSQL 18.7 trial passed 34 tests with zero failures or skips, including the previous admission and recovery suite. An initial rollback test used an unrecognized test exception. Another fixture moved issuance without adjusting its maximum expiry. Both were corrected in isolated tests. Final total across suites was 79.
- [Meeting tests](../../tests/database/instant.ts) cover denied authority, CSRF, retries, forced collision, expiry at equality, revocation, rollback, end, reapplication and two simultaneous starts. In the final run four independent-client barriers observed 9.4, 5.2, 5.0 and 4.7 ms around rollback, rotation, revocation and end. One mixed creation, authorization, join and start sequence took 35.7 ms. The queue test with 100 distinct pending principals, zero seats and rotation took 700 ms including fixture work. These are single-run observations.
- The isolated ledger, fingerprint and role checks passed. A guarded development preflight verified migration 0006. Forward migration took 75 ms and `pnpm db:verify dev` took 35 ms. Account, address, verifier, session and room counts matched before and after. Development data was never reset. The existing development listener was preserved.
- Chrome 159 with two isolated contexts exercised registration through a direct invitation, sign-in, security navigation, keyboard open and Escape, restricted and standalone creation, copying all three forms, clipboard denial, reload, duplicate join, cancellation, grouped code, offline recovery, closure, rejected subsequent entry and replacement after reload. A first code attempt typed before the field enabled. The corrected run awaited readiness and passed. Network observation found one origin and no query or fragment transmission. Local and session storage, IndexedDB, Cache Storage and browser storage usage were empty in the sampled checks.
- Viewports covered 320×650, 390×844, 768×1024, 1280×720 and 1440×900 with light and dark themes. Simulated 4× CPU slowdown and 220 ms latency with 100,000 B/s down and 50,000 B/s up exercised the invitation path. Desktop overflow on the invitation and invalid-entry screens was corrected and recaptured. Twelve ignored screenshots under `.cache/meeting-review/` mask invitation fields. Temporary browser profiles, the verification listener, script and stopped synthetic database were removed.
- [Delivery measurements](../engineering/PERFORMANCE_BUDGETS.md) show initial gzip JavaScript 73,759 → 74,539 B and initial static gzip 82,853 → 84,651 B. Build inspection found no private configuration or server modules. Storage checks passed. The working volume had about 13.24 GiB available initially and 15.53 GiB after cleanup across separate dates. This change includes unrelated machine activity. Project allocation was about 1.03 GiB throughout. Evidence occupies 1,444 KiB. The temporary trial occupied about 68 MiB before removal.

## Remaining boundaries

**High before external use.** This is loopback development only. Mailbox verification, trusted HTTPS transport, distributed abuse defenses and monitored deletion remain release gates. A shared local bucket can deny other users when exhausted.

**Operational.** Background suspension, navigating to settings or losing connectivity can exceed the control lease. No signaling service, real media, physical-device capacity, accessibility certification or public reachability is demonstrated. The 100-person ceiling is policy. Moderator approval, guest attendance, scheduling, targeting and QR remain future work.

## Manual staging inventory

35 paths. Exclude credentials, local databases, caches, screenshots and generated builds.

```text
PROGRESS.md
README.md
apps/api/migrations/0007_instant_meetings.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/instant.ts
apps/web/src/account-ui.tsx
apps/web/src/account.tsx
apps/web/src/meetings.css
apps/web/src/meetings.tsx
apps/web/src/style.css
apps/web/src/tide.svg
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/architecture/REPOSITORY_STRUCTURE.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/DEVELOPMENT_WORKFLOW.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_3A_MEETING_FOUNDATION.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
package.json
packages/contracts/src/index.ts
packages/contracts/src/instant.ts
tests/database/instant.ts
tests/database/trial.test.ts
tests/instant.test.ts
tests/integration/workspace.test.ts
tools/database.ts
tools/dev.ts
```

Suggested human commit · `feat(meetings): implement instant meeting creation and secure invitation requests`
