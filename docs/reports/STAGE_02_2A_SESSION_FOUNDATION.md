# Stage 2.2A · Account session foundation

2026-12-18 · Local review against clean `main` at `109a386` in `niraj2908/together_meet`. Node 26.15.1, pnpm 11.29.1, Fastify 5.12.10, pg 8.23.1 and PostgreSQL 18.7. The prior hosted CI result was supplied by the maintainer. This stage has only local results.

## Decision and trust boundary

[ADR 0007 remains proposed](../architecture/decisions/ADR-0007-authentication-strategy.md). We verified npm archive integrity and inspected Better Auth 1.7.30 and @fastify/session 11.2.2 in memory. The standard Better Auth flow uses the token during storage, cookie handling and refresh. Digest-only persistence and atomic handle replacement through its supported integration remain unproven. The Fastify plugin still needs a suitable store. Neither was installed. No lockfile or manifest changed.

The [session service](../../apps/api/src/database/sessions.ts) uses platform randomness and [migration 0004](../../apps/api/migrations/0004_sessions.sql) for server state. Only isolated fixtures provide synthetic principals. The runtime cannot issue a session from a claimed account ID or read session tables. Account sessions grant no role. Registered meeting commands resolve the current handle through an explicit membership and room device binding. Guest commands cannot use registered device IDs. Revocation fences dependent room grants in the same transaction. The [security design](../security/SESSION_SECURITY.md) and [lock order](../architecture/TRANSACTION_PROTOCOL.md) describe enforcement.

No HTTP authentication handler, cookie issuance, credential collection, provider, email or public application surface was added. Existing origin and body checks remain in force.

## Verification

- `pnpm check` passed once after implementation with both clusters stopped. Type checking, lint, formatting, 25 unit tests, two loopback tests and the production build passed. No failures or skips. The web asset hash was unchanged. The frozen install succeeded and the advisory audit returned zero matches across 144 locked entries. These results exclude uninstalled candidates.
- The [guarded workflow](../engineering/DATABASE_DEVELOPMENT.md) migrated and verified only test. The first database run exposed an invalid fixture that made a co-host visible before its device binding existed. The command denied access. The fixture now creates the membership change and binding in one transaction. The corrected run passed all 20 reported tests including the parent, with zero failed or skipped.
- [Session tests](../../tests/database/sessions.ts) exercised 256-bit opaque handles, SHA-256 storage, malformed and unknown input, ownership, non-sliding lookup, rotation, stale replay, logout, device and global revocation, rollback and connection reuse. Controlled SQL instants checked equality at 30 minutes idle, 12 hours absolute and five minutes of sensitive-action freshness. Real expired fixtures were rejected.
- Independent PostgreSQL clients and observed blocking covered competing renewals, logout across rotation, both global revocation orders and both meeting command orders. Revoking a co-host cancelled its pending approval while preserving the host. All 12 final-seat races ended at exactly 100 seats. Existing lifecycle scenarios passed.
- Unavailable lookup failed closed. A normal restart retained active state. Logical restore excluded all account sessions. Post-restore migration and grant verification passed. No checked-out test clients remained. Both project clusters are stopped. Development storage was untouched and still needs migration 0004 before using the new store.
- Reviewed tracked diffs and new files, unchanged migrations 0001–0003, pool boundaries, error handling, runtime grants, browser output and Git state. Available storage was approximately 15.77 GiB before and 15.74 GiB after, above the 15 GiB reserve. No additional spend or Git writes.

## Remaining limits

**High before public use.** Real identity proof, a separately restricted issuer, HTTPS cookie delivery, session-bound CSRF proof, verified account linking and downstream revocation delivery remain unimplemented. Protect bound parameters from logging and tracing. A compromised service with an active handle can act as its holder. The synthetic guest path requires its own trusted verifier.

**Medium.** Room leases are capped at the session deadline seen during binding. Account renewal deliberately cannot extend that lease. Continuing beyond it needs separately authorized room revalidation. Expired sessions fail validation immediately, but scheduled physical purge of untouched expirations and retired references remains open. Hosted execution of these changes is pending.

## Manual staging inventory

All 20 proposed paths are listed below. Exclude private data, credentials, caches and generated artifacts.

```text
Modified
PROGRESS.md
README.md
apps/api/src/database/meetings.ts
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/REPOSITORY_STRUCTURE.md
docs/architecture/TRANSACTION_PROTOCOL.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
tests/database/fixtures.ts
tests/database/trial.test.ts
tools/database.ts

New
apps/api/migrations/0004_sessions.sql
apps/api/src/database/sessions.ts
docs/reports/STAGE_02_2A_SESSION_FOUNDATION.md
tests/database/sessions.ts
tests/session.test.ts
```

Suggested human commit

`feat(api): bind revocable account sessions to meeting devices`
