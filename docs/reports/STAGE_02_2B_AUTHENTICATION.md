# Stage 2.2B · Local account authentication

18 December 2026 · Clean starting point `9903ea4` on main in `niraj2908/together_meet`. This is a local development milestone. Hosted CI for these changes remains pending human publication.

## What works

The [development listener](../../tools/dev.ts) serves sign-in at `/`, registration at `/signup` and the existing diagnostics at `/diagnostics`. Follow [database setup](../engineering/DATABASE_DEVELOPMENT.md) once through verification. On subsequent starts use `pnpm db:up dev` and `pnpm dev`, then open <http://127.0.0.1:5173/>. Use disposable credentials on a trusted machine. Stop with Ctrl+C and `pnpm db:down dev`. The standalone API entry remains health-only.

The [account UI](../../apps/web/src/account.tsx) supports password managers, keyboard feedback, password visibility, light and dark themes, cancellation and inline errors. Reload restores the current account from the server. The welcome screen shows the unverified address and a working sign-out action. Rechecks on visibility and at one-minute intervals cannot extend the session. A stale screen confers no authority.

| Under `/api/v1/auth` | Server decision |
| --- | --- |
| GET `/session` | Return guest state and a pre-login CSRF proof or validate the cookie and return state, canonical address, verification flag and a session-bound proof |
| POST `/register` | Hash first, reserve the address under a unique constraint and insert identity, account and credential atomically. A duplicate keeps the existing password and returns the same 202 receipt. No automatic sign-in |
| POST `/login` | Verify the password outside a transaction, recheck its verifier under the account lock and issue a new device session. Unknown and incorrect credentials take the same hash path and return identical 401 responses |
| POST `/logout` | Require the current device proof, invalidate server authority, clear the cookie and issue a separate guest bootstrap |

The [transport rules](../security/SESSION_SECURITY.md) cover strict JSON, exact origins, session-bound synchronizer tokens, restricted cookie scopes and health isolation. No browser ID, role or verification claim is accepted. The [issuer boundary](../security/DATABASE_ACCESS_CONTROL.md) isolates four account functions from the meeting login. The existing 256-bit opaque session, digest storage, 30-minute idle limit, 12-hour hard limit and five-minute freshness rule remain intact. Login creates no room device or membership. [ADR-0007](../architecture/decisions/ADR-0007-authentication-strategy.md) remains proposed.

## Credential decisions

- Trim surrounding address whitespace and lowercase the entire ASCII address by product policy. Preserve dots and plus tags. Reject quoted or internationalized mailboxes, malformed labels, local parts over 64 and addresses over 254 characters. Case-sensitive local parts may collide. Never infer control of a mailbox.
- Require 15 Unicode code points after NFC normalization. Preserve spaces and allow paste. Reject ill-formed Unicode and over 1,024 UTF-8 bytes before or after normalization. No truncation. Compare common whole passwords and uniform repetitions against a small local rule set without transmitting candidates. A broader offline compromised-password list remains a deployment gate. See [NIST password guidance](https://pages.nist.gov/800-63-4/sp800-63b.html).
- [Node crypto](https://nodejs.org/api/crypto.html) supplies asynchronous Argon2id and constant-time comparison. Profile 1 uses 32 MiB, three passes, parallelism one, a fresh 16-byte random salt and a 32-byte verifier. This exceeds the [OWASP minimum](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) of 19 MiB and two passes at parallelism one. Unknown accounts use a dummy derivation. Reject unknown profiles. For a future upgrade, first migrate to an explicit old/new allowlist, verify the old profile, rehash with a fresh salt and replace only the unchanged credential under lock. No upgrade runs today.
- Two concurrent hashes per process cap nominal working memory at 64 MiB. Excess work returns 429 without a queue. Registration and login share a 60-second fixed window of eight attempts per canonical address and 40 total. No persisted lockouts. Generic responses reduce [enumeration signals](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html). Identical end-to-end latency is unproven.
- Apple M1, 8 GB, Node 26.15.1. Six sequential synthetic hashes took 53.9, 45.1, 42.0, 40.7, 41.7 and 44.8 ms. Two parallel hashes completed together in 54.27 ms. A 5 ms timer fired 58 times across the probe. Starting RSS was 80,478,208 bytes and process peak RSS was 148,928 KiB. These are local observations, with no throughput guarantee.

## Verification

| Check | Result |
| --- | --- |
| PostgreSQL 18.7 | Verified migration 0004 on both clusters, bringing development forward from 0003. Applied [0005](../../apps/api/migrations/0005_password_accounts.sql) to isolated test first, then development. Verified five migrations and restricted grants on both. No edits to 0001–0004 or development reset |
| `TM_DB_TEST=isolated pnpm test:db` | 24 passed including the parent, zero failures or skips. Real HTTP, concurrency, verifier storage, fixation, CSRF, replay, rollback, privilege denial, database outage, device revocation and admission regressions. Twelve final-seat races across both orders. Logical recovery restored two synthetic account credentials and zero live sessions |
| `pnpm check` | Type checks, lint, formatting, 30 unit tests, 2 loopback integration tests and production build passed. Zero failed or skipped. No database or crypto implementation markers found in the browser build |
| Second pass | Checked duplicate login use of a pre-login proof, stale cookies, secret exposure, issuer grants, hash bounds and startup isolation. A mistyped test selector could select development. Changed startup to reject it. Rechecked type, lint, format and both integration tests including malformed selector and production-mode denial |
| Dependencies | Frozen install with pnpm 11.29.1 passed. Audit reported zero advisories. No dependency or lockfile changes. The database test script now selects source contracts. No paid services |
| Handoff | Checked tracked changes and new sources, relative links, TypeScript imports, browser bundles and whitespace. The secret scan flagged the existing synthetic browser leak-test sentinel only. No staged files or Git configuration changes |
| Resources | Free disk moved from 15.76 to about 15.62 GiB. Both guarded clusters and review listener stopped. Local secrets are ignored and mode 0600 |

Chrome 159.0.8154.108 used synthetic identities and the isolated test database on loopback. Checked sign-up, input errors, visibility toggle, wrong password, keyboard submission, sign-in, refresh, unverified status, logout, stale refresh and diagnostics. Checked 1440×900, 1280×800, 768×1024, 390×844 and 320×650. Fixed dark-mode message contrast, tablet artwork clipping and a scrollbar-related false positive. The final run showed no horizontal overflow, unexpected external traffic or script exceptions. No real credentials were captured. Review the ten local PNGs in ignored `.cache/auth-review/`. Other engines, assistive technology and real HTTPS deployment remain unverified.

## Remaining risks

- **High for public deployment.** Loopback HTTP cookies can reach other ports on the same host. A compromised issuer or process can impersonate accounts. Unverified address reservation allows squatting. Require a reviewed TLS boundary, operational credential isolation, mailbox proof and safe recovery before public use.
- **Medium.** Process-local throttles and CSRF state reset on restart. Flooding can temporarily block unrelated users. Registration followed by login can reveal whether a chosen address was available. Shared abuse controls, a larger blocklist and timing analysis remain open.
- **Operational.** Durable email and verifier data survive normal stops. The recovery drill uses only synthetic data and excludes live grants. Production deletion, encrypted backups and retention automation remain open. No OAuth, recovery, email delivery or meeting API is enabled.

## Manual staging inventory

Only the following paths belong in the human review. Exclude all generated output, local databases, screenshots, profiles, secrets and caches.

```text
Modified
PROGRESS.md
README.md
apps/api/src/app.ts
apps/api/src/database/config.ts
apps/api/src/database/sessions.ts
apps/web/index.html
apps/web/src/main.tsx
apps/web/src/style.css
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/REPOSITORY_STRUCTURE.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/DEVELOPMENT_WORKFLOW.md
docs/engineering/TESTING_STRATEGY.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
package.json
packages/contracts/src/index.ts
tests/database/trial.test.ts
tests/integration/workspace.test.ts
tools/cluster.ts
tools/database.ts
tools/dev.ts

New
apps/api/migrations/0005_password_accounts.sql
apps/api/src/auth.ts
apps/api/src/database/accounts.ts
apps/web/src/account.css
apps/web/src/account.tsx
apps/web/src/coast.svg
apps/web/src/conversation.svg
docs/reports/STAGE_02_2B_AUTHENTICATION.md
packages/contracts/src/auth.ts
tests/auth.test.ts
tests/database/auth.ts
```

Suggested commit · `feat(auth): add local password accounts and browser sessions`
