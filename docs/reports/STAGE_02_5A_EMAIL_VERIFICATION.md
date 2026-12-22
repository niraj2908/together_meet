# Stage 2.5A · Offline email verification

2026-12-23 · Baseline `1526c84` · Local engineering evidence · ₹0 additional expenditure

## Scope and trust

**No real email was sent.** Normal local startup shows an availability explanation in Account security → Verify email. Only an explicitly constructed test app in isolated mode can deliver a code to an in-memory fixture. No flag alone enables delivery. The database additionally requires the test database name, test cluster marker and an exact `example.invalid` domain. A separate constrained flag records synthetic assurance. There is no HTTP inbox, email link or automatic confirmation.

[ADR 0007](../architecture/decisions/ADR-0007-authentication-strategy.md) stays proposed. Keep the current issuer and Argon2id profile. [Session rules](../security/SESSION_SECURITY.md) define the digest, attempt counts and deadlines. [Migration 0009](../../apps/api/migrations/0009_email_verification.sql) appends to the existing ledger. The runtime retains five approved functions and the issuer has nine. Neither has direct table access. Development data and migrations 0001–0008 were untouched.

## HTTP and state transitions

All endpoints use POST under `/api/v1/auth/` with an active session, exact origin, synchronizer token, strict bounded JSON and no-store responses. Unknown keys and duplicate fields fail closed.

| Operation | Fields | Result |
| --- | --- | --- |
| `email-status` | Empty object | Availability, ready, sending, pending, failed, expired or verified, with bounded relative times. No idle renewal |
| `email-request` | `currentPassword` | Reserve or replace under lock, dispatch outside the transaction, then acknowledge by digest. A timeout cannot make a code usable |
| `email-confirm` | `currentPassword`, `code`, `newPassword` | Validate a live proof in the issuing browser, replace the verifier, advance the epoch, revoke sessions and dependent meeting devices, consume proof and mark test assurance atomically. Return a fresh signed-out context |

The dialog masks input, supports paste and password managers, announces status, counts down resend and requires matching new passwords. Server time wins. An invalid proof yields a generic failure. Limits, invalid sessions and infrastructure errors have separate safe responses. No automatic retries after uncertain commits. Reopen settings to check status or sign in again.

A pre-registered password cannot survive confirmation. A person lacking the current credential cannot use this as an independent recovery path. After fresh login the existing server policy can authorize a **new** verified test host. A signed-in restricted creator loses the sponsored device. No guest, meeting, pending admission or host permission is transferred.

## Verification evidence

- Offline frozen installation reused the checkout. `pnpm check` passed type checking, lint, formatting, 60 unit tests, 2 loopback integration tests and production builds. `pnpm audit` reported zero advisories. No package or lockfile changes.
- PostgreSQL 18.7 in a fresh guarded trial. `pnpm test:db` passed 50 tests including transactional clock equality, one millisecond before expiry, failure rollback, replacement, wrong password, invalid purpose, stale sessions, address change and change back, session rotation during delivery, deletion, account revocation and authorization isolation. The first combined run exhausted the pre-existing anonymous-host quota. The new fixture now runs first and retires only its own already-closed room. The original quota denial remains tested.
- Two simultaneous sends yielded one pending and one limited in 52.9 ms. Two confirmations yielded one success and one denial in 134.8 ms. Each is a single paired observation. The 10,690 B synthetic logical archive restored in a 125.97 ms rebuild and restore drill. Verified test provenance survived. Outstanding codes and sessions did not. `pnpm db:verify test` confirmed all nine migrations and restricted grants before and after the trial. Bounded cleanup retired 16, 1, then 0 expired rows under controlled rollback. Post-restore maintenance found no live records to retire.
- Installed Chrome 159 ran the [reproducible flow](../../tests/browser/verification.ts) with synthetic registration, sign-in, settings, send, invalid input, Escape and focus return, reopening, confirmation, forced sign-out and fresh login. Checked pending dialog reflow at 320×650, 390×844, 768×1024, 1280×720 and 1440×900 in both themes. Fixed short-desktop overflow and retested. The shortest viewport allows dialog scrolling. No script-visible cookies or local/session storage entries observed.
- A separate three-context smoke run used normal startup without delivery. It checked the unavailable message, restricted creation, invitations, guest and member requests, rejection, admission, lock, removal, end and device-preview release. Fake capture only, muted speaker output, 110 same-origin requests and zero observed page errors. Guest admission released preview under 4× CPU slowdown and constrained networking. A late member permission result also released its tracks. These are synthetic desktop checks.
- Five masked PNGs are ignored in `.cache/verification-review/` — `settings.png`, `request.png`, `pending-mobile.png`, `pending-dark.png` and `verified.png`. Temporary profiles, helper and stopped test cluster removed. Ports 5217 and 5218 released.

## Measurements

Five sequential new synthetic accounts, warm local issuer, no HTTP or provider latency. Counted client query calls without capturing values. Each guarded transaction adds begin, identity check, commit and connection reset. SQL function internals are excluded.

| Operation | Observed range | Median | Application statements | Total client calls |
| --- | ---: | ---: | ---: | ---: |
| Request and delivery acknowledgment | 45.1–48.6 ms | 45.9 ms | 4 | 20 |
| Pending status | 1.3–1.7 ms | 1.4 ms | 2 | 10 |
| Confirm and revoke | 86.4–88.0 ms | 87.4 ms | 3 | 15 |

No client held in the adapter and zero issuer clients busy after the sample. Four runtime and two issuer slots unchanged. One pending tuple measured 226 B. The warmed challenge relation including indexes stayed at 65,536 B during five cycles. The trial database grew from 7,829,183 B at initialization to 12,416,703 B after all migrations, tests and restore. This includes unrelated regression fixtures. The stopped trial occupied 69,496 KiB before disposal. Browser and database preflights showed zero shortfall. Free disk sampled at 14.39 GiB before and 14.35 GiB after. Masked evidence totals 408,880 B.

Using per-file Node gzip, entry JavaScript went from 74,661 to 74,845 B and initial static assets from 87,024 to 87,270 B (283,661 B raw). Lazy security is 4,906 B, meetings 9,396 B and preview 5,716 B. Initial local development load observed 289,130 B over nine requests including headers. No issuer, database, private configuration or server-only markers in the browser build. See [budgets](../engineering/PERFORMANCE_BUDGETS.md).

## Release boundaries

- **High** — no public mailbox proof, deliverability or HTTPS deployment. Require a separately reviewed provider, sender authentication, abuse controls, independent recovery, explicit linking and proof of deletion before enabling public identities. Local sign-in before verification is a development exception.
- **High** — never import test data into a live identity store. Reconcile revocations, password changes and deletions newer than any backup before reopening service. The synthetic recovery drill does not prove production recovery.
- **Medium** — process limits need shared enforcement before scaling. Schedule and monitor [bounded cleanup](../engineering/DATABASE_DEVELOPMENT.md), enforce the unverified-account retention target and validate delivery failure handling with real infrastructure. No background worker added.
- **Medium** — manual screen-reader, physical mobile and non-Chromium testing remain open. Preserve all [Stage 2 gates](../roadmap/IMPLEMENTATION_ROADMAP.md).

## Exact manual staging inventory

34 paths including this report. Exclude all local evidence, credentials and generated output.

```text
PROGRESS.md
README.md
apps/api/migrations/0009_email_verification.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/accounts.ts
apps/api/src/database/verification.ts
apps/api/src/verification.ts
apps/web/src/account-ui.tsx
apps/web/src/meetings.tsx
apps/web/src/security.css
apps/web/src/security.tsx
apps/web/src/verification.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5A_EMAIL_VERIFICATION.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/PRIVACY_MODEL.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
packages/contracts/src/auth.ts
tests/browser/verification.ts
tests/database/trial.test.ts
tests/database/verification.ts
tests/verification.test.ts
tools/database.ts
tools/dev.ts
```

Suggested human commit — `feat(auth): add session-bound offline email verification`
