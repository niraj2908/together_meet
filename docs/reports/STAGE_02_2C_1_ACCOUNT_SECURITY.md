# Stage 2.2C-1 · Account security

Local-only work from `11a2f6f` on `main`. The signed-in screen links to `/security`. [Development setup](../engineering/DATABASE_DEVELOPMENT.md) retains existing credentials and data. The isolated test workflow uses synthetic accounts exclusively.

## Browser sessions

The [settings screen](../../apps/web/src/security.tsx) reports browser sign-ins without inferring hardware identity. A random management reference cannot authenticate. The server returns the current session first and then the most recent others, breaking ties by reference. The first 50 rows are visible. A truncation notice explains that bulk actions cover every applicable session. Activity reflects issuance or explicit renewal only. No IP address, browser fingerprint, full user agent or location is collected. Polling and page restoration check authority without extending idle time.

## API under `/api/v1/auth`

| Operation | Successful result |
| --- | --- |
| GET `/sessions` | Verified live session, canonical email, verification flag, bounded list, current indicator, creation, activity and effective expiry |
| POST `/revoke` | A current password and another session’s public reference revoke just that session. Unknown, already revoked, own and foreign targets all return 404 |
| POST `/revoke-others` | A current password ends every other session, leaving the caller and its deadline unchanged |
| POST `/revoke-all` | A current password ends all sessions, expires the cookie and bootstraps a fresh guest |
| POST `/change-password` | A current password and different policy-valid new password replace the verifier and end all sessions atomically. The confirmation field stays in the browser |

Each mutation requires exact origin and independent session-bound CSRF proof. See [session security](../security/SESSION_SECURITY.md) for reauthentication and race handling. The [migration](../../apps/api/migrations/0006_account_security.sql) reuses the account lock and meeting-device revocation path. No grant is added to the meeting runtime. [Privilege verification](../security/DATABASE_ACCESS_CONTROL.md) checks the exact function sets. Manual cleanup skips locked accounts and retires at most 16 candidates per invocation, retaining required room references and invalidations.

## Verification

19 December 2026 · Apple M1, 8 GB, Node 26.15.1, pnpm 11.29.1 and PostgreSQL 18.7. The isolated database, Chrome and workspace checks run sequentially. The frozen installation reused existing packages. No dependency or lockfile change. `pnpm audit --json` returned zero advisories. Additional expenditure was ₹0.

| Check | Evidence |
| --- | --- |
| PostgreSQL | `pnpm db:verify test` verified six migrations and both roles before and after the trial. Applied migrations 0001–0005 are unchanged. Two `pnpm db:clean-sessions test` runs after restore found zero eligible rows |
| `TM_DB_TEST=isolated pnpm test:db` | 28 passed including the parent, zero failed or skipped, 5.10 s. The [HTTP tests](../../tests/database/auth.ts) exercise ownership, CSRF, malformed inputs, replay, expiry, offline failure, Unicode and old/new password checks |
| [Concurrent operations](../../tests/database/security.ts) | Independent clients used observed PostgreSQL lock waits. One password change won, a second lost its authority. Earlier-issued login sessions were invalidated and stale verifier issuance was denied. Rollback preserved the old credential. Bounded cleanup skipped a busy account and preserved meeting cutoff evidence |
| Regression and recovery | Verified both rotation/revocation orders, pool isolation and meeting denial. Twelve final-seat contests alternated winners. Restart took 149 ms and isolated restore took 100 ms. Three synthetic credentials and zero live sessions survived recovery |
| Workspace | Type checking, lint and formatting passed after correcting an SVG accessibility issue, CSS specificity, template strings and formatting. 31 unit and 2 loopback tests passed with no failures or skips. An in-memory Vite production build emitted six outputs, including 244,240 bytes of JavaScript without server-only markers. The [1R follow-up](STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md) passed the complete on-disk `pnpm check` with five additional unit tests |
| Development | The original check reported `pending_migrations`. After isolated validation, 1R applied 0006 to the existing development cluster, verified the catalog and both restricted roles, and checked that aggregate row counts were preserved |

Chrome 159.0.8154.108 used two isolated cookie stores in a disposable profile and one synthetic account. Both saw the same two sessions with their own current indicator. Single revocation, password change and global sign-out each produced HTTP 401 on the other browser’s next protected read. Also checked sign-out of others, mismatched confirmation, rejection of the previous password, sign-in with the new one, back navigation, keyboard focus, Tab and Escape. The run observed loopback traffic only and no script exceptions. The test server and browser exited and the profile was removed. The test cluster was stopped. The pre-existing development cluster was left running.

Seven reviewed PNGs in ignored `.cache/security-review/` total 640 KiB. Light settings at 1440×900, 768×1024, 390×844 and 320×650, dark settings at 1280×800, and both confirmation and password dialogs showed no horizontal overflow. Vertical scrolling is expected on smaller displays.

The original run measured 15.70 GiB free before startup and 14.29 GiB after Chrome. Free space later reached 14.25 GiB. The former workstation reserve blocked completion. See [1R](STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md) for the replacement policy and final measurements.

## Remaining risks

- **High for deployment.** Use disposable credentials on trusted loopback only. The trusted issuer can impersonate an account. Plain HTTP cookies can reach other local ports. Mailbox ownership is unverified. Production TLS, stronger issuer isolation and mailbox proof remain required.
- **Medium.** Rate limits and CSRF state are process-local. Cleanup needs explicit operation. A remote browser can show stale information until its next check. Server authority must be checked on every request. A lost response can require fresh login.
- **Unverified.** No claim of physical device recognition, live media disconnection, hosted CI execution or other browser engine coverage.

## Original account security inventory

This list records the 27 files before the resource review. Use the [combined inventory](STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md) for manual staging.

```text
Modified
PROGRESS.md
README.md
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/accounts.ts
apps/web/src/account.tsx
apps/web/src/style.css
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/REPOSITORY_STRUCTURE.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/TESTING_STRATEGY.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
package.json
packages/contracts/src/auth.ts
tests/auth.test.ts
tests/database/auth.ts
tests/database/trial.test.ts
tools/database.ts
tools/dev.ts

New
apps/api/migrations/0006_account_security.sql
apps/web/src/account-ui.tsx
apps/web/src/security.css
apps/web/src/security.tsx
docs/reports/STAGE_02_2C_1_ACCOUNT_SECURITY.md
tests/database/security.ts
```

Suggested commit · `feat(auth): add account security and revocable device sessions`
