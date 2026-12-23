# Stage 2.5B · Password recovery and account lifecycle

2026-12-23 · Baseline `db7751c` · Local synthetic qualification · ₹0

## Scope and decisions

**Forgot password** opens a lazy signed-out flow. The normal application explains that recovery is unavailable. The in-memory test adapter is the only delivery path. It accepts separate verification and reset purposes. PostgreSQL also requires the guarded test cluster, an existing password credential and an already offline-verified `example.invalid` identity. Reset preserves that provenance. The development database was left untouched. [ADR-0007](../architecture/decisions/ADR-0007-authentication-strategy.md) remains proposed.

All operations below use explicit JSON POST under `/api/v1/auth/` with exact origin, no-store and CSRF bound to the pre-login cookie for recovery or active session for deletion. See the [contracts](../../packages/contracts/src/recovery.ts) and [proof limits](../security/SESSION_SECURITY.md).

| Action | Behavior |
| --- | --- |
| `recovery-status` | Empty body. Report environment availability without an address |
| `forgot-password` | Canonical address. Same test-mode 202 receipt for valid input regardless of eligibility, delivery failure or internal saturation. No change to sign-in access |
| `reset-password` | Address, independent code and policy-compliant replacement. Reject wrong, expired, superseded and used proofs generically. Require manual sign-in after success |
| `delete-account` | Current password and explicit deletion confirmation. Check the locked verifier and session, revoke authority, remove sign-in data and return to signed-out state |

Delivery runs outside database transactions. A missing acknowledgment leaves a replacement unusable and preserves a previous live code through its original deadline. Wrong guesses require a matching random selector to consume attempts. Neither purpose can complete the other. The client can retry after failure or check sign-in after an ambiguous outcome. No raw proof in URLs, saved application state, database rows or logs.

[Migration 0010](../../apps/api/migrations/0010_account_lifecycle.sql) serializes identity operations on the account. A successful reset replaces the Argon2id verifier and revokes both challenge types, all sessions and dependent devices in one commit. Deletion uses the same epoch and revocation path. Owned and sponsored rooms close without transferring authority. Independent guest identities and unrelated accounts remain separate. The 24-hour signup cutoff applies before cleanup. Refer to the [schema](../architecture/DATABASE_SCHEMA.md), [role checks](../security/DATABASE_ACCESS_CONTROL.md) and [maintenance and restore procedure](../engineering/DATABASE_DEVELOPMENT.md).

## Verification

- Pinned Node 26.15.1 and pnpm 11.29.1. Offline frozen installation and resource preflights passed. No new dependencies or lockfile change. `pnpm check` passed strict types, Biome lint and format, **62 unit and 2 integration tests** and both production builds. `pnpm audit --json` reported zero advisories. Browser bundle inspection found no server-only configuration or private markers.
- Fresh isolated PostgreSQL 18.7 trial. Ten migrations in 158 ms. `db:verify test` passed in 41 ms before and 51 ms after the drill, with exactly five runtime and eleven issuer functions and no application table access. `pnpm test:db` passed **57 tests** in 20.69 s. **121 automated tests total, zero failed or skipped.** No development migration or cleanup.
- [Seven lifecycle cases](../../tests/database/lifecycle.ts) exercise denial, failure, stale delivery, replay, CSRF, purpose and address isolation, limits, deadline equality, rollback, revocation, room ownership, signup expiry and cleanup. Eight lock-ordered pairs pit reset against reset, sign-in, password change and deletion in both orders. Pair times ranged from 1.1 to 11.9 ms. A competing old credential cannot survive a committed reset. A draft constraint that rejected valid epoch updates was corrected before the fresh trial.
- [Logical restore](../../tests/database/trial.test.ts) used an 11,028 B durable archive and a separate later marker export. Rebuild and restore took 688 ms. Both stale identities were blocked before reconciliation. The first pass handled two and the next zero. A separate 17-marker fixture produced batches of 16, 1 and 0 in 3.1 ms including setup. `db:clean-accounts test` also completed with no due work.
- Chrome 159 on macOS ran the [lifecycle smoke test](../engineering/TESTING_STRATEGY.md). Verified registration, settings, offline verification, wrong then valid reset, old password rejection, fresh login, keyboard deletion and denied login after deletion. The verification path covered five widths from 320 to 1440 px in both themes. New panels received representative narrow and desktop checks. A separate normal-mode smoke exercised restricted host, guest and member requests, rejection, approval, lock, removal, end and synthetic device preview. Observed 112 same-origin requests and no persistent application storage in that regression. No personal devices or retained screenshots.

## Local measurements

Apple M1, 8 GB. Five warm service calls per row, sequential, milliseconds. Counts are application SQL statements and total driver queries including begin, identity check, commit and connection cleanup. Database function internals are excluded. Only counts were recorded.

| Operation | Median | Range | SQL / total |
| --- | ---: | ---: | ---: |
| Request and offline delivery acknowledgment | 2.93 | 1.49–3.96 | 2 / 10 |
| Confirm and replace password | 58.00 | 51.72–81.79 | 1 / 5 |
| Unknown or invalid confirmation | 53.74 | 51.07–107.15 | 1 / 5 |
| Reauthenticate and delete | 58.64 | 50.87–63.85 | 3 / 15 |
| Retire one expired signup | 1.46 | 1.33–9.15 | 1 / 5 |

Fastify injection medians for five eligible and five unknown requests were 0.37 and 0.33 ms respectively. These samples cannot establish timing indistinguishability or production percentiles. Delivery held no checked-out connection. Both pools returned to zero busy clients with runtime and issuer caps unchanged at four and two.

Entry JavaScript gzip grew from 74,845 to 74,969 B. Initial static gzip grew from 87,270 to 87,436 B. Recovery loads 2,004 B gzip on demand. [Budgets](../engineering/PERFORMANCE_BUDGETS.md) passed. One recovery tuple measured 218 B. Warm relation sizes including indexes stayed at 81,920 B for recovery and 57,344 B for markers across five cycles. Trial database size grew from 7,829,183 to 12,654,271 B across migrations, fixtures, restore and sampling. This includes unrelated trial tables.

Available disk measured 15,081,356 KiB initially and 14,586,860 KiB after trial disposal. Project allocation measured 1,087,480 and 1,087,848 KiB respectively before the documentation pass. Volume-wide changes include other activity. Resource checks reported no shortfall. Owned browser profiles, listeners and disposable trial data were released.

## Remaining risks and gates

- **High · restore freshness and erasure.** The drill held the separate markers in memory. Missing markers could revive deleted identities or obsolete credentials. Block reopening without independent current records and confirmed seven-day backup bounds. Validate WAL, replicas, key custody and physical erasure separately. Schedule bounded cleanup and alert on retained UUID references or purge delays.
- **High · public identity.** There is no production delivery, real mailbox proof, pre-registration reclaim or independent re-enrollment after stale verifier removal. Require private delivery, owner notifications and review before enabling any of these.
- **Medium · availability and abuse.** Fixed local budgets and four best-effort dispatch slots can drop work. Test shared throttling, outage recovery and timing at realistic load before public use. Physical mobile and assistive-technology qualification remain open.

## Manual staging inventory

35 files. Exclude the pre-existing local agent instructions, caches, credentials, database files and generated output.

```text
PROGRESS.md
README.md
apps/api/migrations/0010_account_lifecycle.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/accounts.ts
apps/api/src/database/recovery.ts
apps/api/src/recovery.ts
apps/api/src/verification.ts
apps/web/src/account-ui.tsx
apps/web/src/account.tsx
apps/web/src/recovery.tsx
apps/web/src/security.css
apps/web/src/security.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5B_ACCOUNT_RECOVERY_AND_LIFECYCLE.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
package.json
packages/contracts/src/auth.ts
packages/contracts/src/index.ts
packages/contracts/src/recovery.ts
tests/browser/verification.ts
tests/database/lifecycle.ts
tests/database/trial.test.ts
tests/recovery.test.ts
tools/database.ts
```

Suggested commit · `feat(auth): add isolated password recovery and account deletion`
