# Stage 2.5C-2 · Passkeys and WebAuthn

2026-12-23 · Baseline `3c3f27d` · Local synthetic qualification · ₹0

## Delivered

**Account security → Passkeys** supports up to five credentials, optional short labels, confirmation with the current password and explicit removal. **Passkey sign-in** requests a discoverable credential without an email address. The client handles cancellation, unavailable native APIs, rejected credentials and ambiguous results. It never prompts during capability detection. Password sign-in and independent recovery remain available under their existing eligibility rules.

Only the [isolated browser trial](../engineering/TESTING_STRATEGY.md) enables ceremonies at `http://localhost:5219` with RP ID `localhost`. It requires a dedicated synthetic profile and verified offline account. Normal loopback, production mode and provider fixtures cannot activate this trial. The local API checks the actual Host and exact Origin. No wildcard, trust-store change or external service. Never reuse test credentials or deploy this HTTP exception.

[ADR-0007](../architecture/decisions/ADR-0007-authentication-strategy.md) remains proposed. Use [SimpleWebAuthn 14.2.1](../engineering/DEPENDENCY_INVENTORY.md) for server verification and native WebAuthn on the client. The verifier and UI load on demand. No new browser dependency.

## Authority and failure handling

Eight [POST actions](../../packages/contracts/src/passkeys.ts) under `/api/v1/auth/` use the existing no-store, JSON, 8 KiB and browser-bound CSRF protections. The trial allows 24 actions per browser and 120 per process per minute with an additional shared account security budget for password checks.

| Scope | Actions | Successful outcome |
| --- | --- | --- |
| Pre-login cookie only | `passkey-login`, `passkey-assert`, `passkey-cancel-login` | No account selector. Signed proof maps to an existing credential and opaque user handle. Fresh opaque session cookie on commit, then ordinary session restoration |
| Account session | `passkey-list`, `passkey-enroll`, `passkey-register`, `passkey-cancel-enrollment` | List management references, labels and dates. Fresh password check before returning enrollment options. Exclude existing IDs and revalidate the account under lock |
| Account session and password | `passkey-remove` | Delete the owned credential, advance the epoch, revoke all sessions and dependent authority. Keep the password fallback and other keys. Require fresh login |

[0012](../../apps/api/migrations/0012_passkeys.sql) implements [ceremony storage](../architecture/DATABASE_SCHEMA.md) and single-use claims. An unknown ID, mismatched handle, invalid signature or stale challenge grants nothing. Validation failures return generic errors. A failed verifier or interrupted completion cannot unspend the claim. Expiry is authoritative even if [cleanup](../engineering/DATABASE_DEVELOPMENT.md) has not run. The [session policy](../security/SESSION_SECURITY.md) covers counters, lost devices, recovery and cancellation.

**Correction during trial.** Initial issuance inherited password freshness. [0013](../../apps/api/migrations/0013_passkey_assurance.sql) keeps a separate session flag through rotation and closes direct issuer access to the unmarked assertion function. Neither passkey nor federated sessions can initiate or accept co-host delegation. Snapshots suppress ineligible targets. No new device, role, sponsorship or seat is inherited. Apply both migrations before serving a trial. Discard all earlier disposable sessions. The normal development database was left untouched.

## Verification evidence

- Node 26.15.1 and pnpm 11.29.1. Frozen offline installation and `pnpm audit --json` passed, zero reported vulnerabilities. `pnpm check` passed strict type checking, lint, formatting, 69 unit tests, two integration tests and production builds.
- Guarded `pnpm test:db` passed 72 tests, including the suite wrapper. Combined Node totals were 143 passing, zero failing, cancelled or skipped. [Signed ES256 fixtures](../../tests/database/authenticator.ts) and [database tests](../../tests/database/passkeys.ts) covered wrong ceremony, RP, origin, cross-origin data, missing presence or verification, unknown credential, wrong handle, forged signature, cancellation, replay, credential cap, concurrent claims, duplicate registration, zero and advancing counters, stale epochs and reset or deletion during completion. Two clients contended under real locks. A rollback preserved the credential. With the database clock frozen, claims succeeded at 119,999 ms and failed at 120,000 ms.
- PostgreSQL 18.7 verified all 13 migrations and [restricted grants](../security/DATABASE_ACCESS_CONTROL.md) after the suite, 62 ms. Five runtime and 20 issuer entry points. Direct tables, owner cleanup and unmarked assertion issuance denied. Existing meeting, guest, control, session, recovery, password and provider tests passed. The restricted logical restore excluded passkey owners, credentials and attempts both before and after reconciliation. The 11,176 B archive drill took 523.57 ms to rebuild and restore.
- Two separate installed Chrome runs passed outside the automated totals. The [harness](../../tests/browser/verification.ts) exercised virtual CTAP2 registration, duplicate exclusion, two keys, cancellation, discoverable sign-in, CSRF denial, removal, rejected reuse and password fallback. It also ran synthetic Google and GitHub flows, verification, password reset, deletion and stale sign-in denial. Layout checks included 320 px reflow, theme switching and the existing keyboard and network assertions. No script-visible cookies, local or session storage entries or off-origin resource destinations observed at the final checks. No personal authenticator, email delivery, live provider or screenshots.
- The listening test database stopped. Only the run-owned trial and temporary Chrome profiles were removed. No changes to system security settings or development data.

## Local measurements

Five warm samples on the development machine for each completion, in milliseconds. Each includes a committed claim, library verification and a separate finalizing transaction. Excludes enrollment password hashing, options, browser interaction, user verification delay and HTTP. These are small local samples.

| Completion | Observations | Median |
| --- | --- | ---: |
| Registration | 3.60, 1.74, 1.58, 1.32, 1.17 | 1.58 |
| Authentication | 1.90, 2.07, 1.71, 1.55, 1.51 | 1.71 |

By code path, enrollment uses five application SQL calls including profile and password lookup, sign-in three, removal three, listing and cancellation one each. Each successful transaction adds BEGIN, guard, COMMIT and DISCARD ALL. Subsequent list or profile refresh adds one application call. Issuer pool two, runtime four. Zero checked-out or waiting clients at sample end. Owner and ES256 credential tuples measured 88 and 200 B via `pg_column_size`, excluding indexes and page overhead. Cleanup retired 16, 1 and 0 attempts in 4.82 ms total.

[Delivery](../engineering/PERFORMANCE_BUDGETS.md) stayed within static budgets. Entry JS gzip 75,262 → 75,767 B. Initial static gzip 87,803 → 88,310 B and raw 285,461 → 287,418 B across HTML, entry JS/CSS, mark, conversation and coast. Lazy passkey chunk 7,282 B raw and 2,894 B gzip. No verifier, database, provider-secret or private-path markers in browser assets. No network speed inference.

The operation checks reported zero shortfall. The disposable database grew from 7,829,183 to 14,186,175 B across all fixtures and rebuilds. Its stopped cluster occupied 72,192 KiB including WAL. Free space was 14,508,896 KiB initially and 14,288,796 KiB after disposal. These filesystem snapshots include unrelated activity.

## Outstanding gates

- **High before deployment.** Establish dedicated HTTPS origin and RP ownership, production assurance and independent recovery, enrollment and revocation alerts, incident response and current deletion fences. Restoring arbitrary physical snapshots is unsafe. Never import synthetic keys. Confirm reviewed issuer integrity and shared rate limits before enabling a public service.
- **Medium interoperability.** Test real synced and device-bound credentials, security keys, Safari, Firefox, iOS and Android, RS256 authenticators, accessibility with assistive technology, migration between devices and recovery after counter divergence. The trial rejects suspicious non-increases and cannot prove external manager deletion. No biometric or authenticator private material is collected.
- **Operational.** Schedule and monitor expiry sweeps and test multi-process backpressure and interrupted responses. A client may need a new ceremony after network loss. External consent, organization support and the existing roadmap remain separate gates.

## Manual staging inventory

42 paths. Exclude the pre-existing local `AGENTS.md` edit, generated output and ignored trial data.

```text
PROGRESS.md
README.md
apps/api/migrations/0012_passkeys.sql
apps/api/migrations/0013_passkey_assurance.sql
apps/api/package.json
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/passkeys.ts
apps/api/src/passkeys.ts
apps/api/src/webcrypto.d.ts
apps/web/src/account-ui.tsx
apps/web/src/account.tsx
apps/web/src/passkeys.tsx
apps/web/src/recovery.tsx
apps/web/src/security.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/DEPENDENCY_INVENTORY.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5C_2_PASSKEYS.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
packages/contracts/src/index.ts
packages/contracts/src/passkeys.ts
pnpm-lock.yaml
tests/boundaries.test.ts
tests/browser/verification.ts
tests/database/authenticator.ts
tests/database/control.ts
tests/database/lifecycle.ts
tests/database/passkeys.ts
tests/database/trial.test.ts
tests/passkeys.test.ts
tools/database.ts
tools/dev.ts
```

Suggested manual commit · `feat(auth): add isolated WebAuthn passkey sign-in and credential management`
