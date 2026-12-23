# Stage 2.5C-1 · External authentication foundation

2026-12-23 · Baseline `ceeb38f` · Isolated local qualification · ₹0

## What works

**Google and GitHub sign-in** opens from the signed-out form. **Linked identities** opens in Account security. The normal application explains that providers are unavailable. Only the isolated harness supplies adapters and local consent. Both code paths use real authorization builders, token response handling and the existing password account’s opaque session store. The harness supplies synthetic HTTP responses and its own signing key. No provider account, real authorization, external credential or live delivery was used.

[ADR-0007](../architecture/decisions/ADR-0007-authentication-strategy.md) remains proposed. Use [jose 6.3.1](../engineering/DEPENDENCY_INVENTORY.md) only in [the provider module](../../apps/api/src/providers.ts). Keep proof and [transaction handling](../../apps/api/src/external.ts) independent of React. A provider cannot create an account or supply local mailbox verification. An unknown issuer and subject pair fails even on an exact email match. A changed or absent provider email has no effect.

## Protocol and authority

Under `/api/v1/auth/` the five [POST contracts](../../packages/contracts/src/external.ts) use the existing same-origin JSON, size, no-store and CSRF gates. `external-status` and `external-login` use signed-out browser proof. `external-list` returns provider names for the current account. `external-link` and `external-unlink` require an explicit action confirmation and the current password. Unlink requires the fallback credential, advances the account epoch and signs out everywhere.

Two fixed callback GETs accept browser navigation. [Session security](../security/SESSION_SECURITY.md) specifies state, nonce, PKCE S256, cookie binding and five-minute deadlines. No provider HTTP call holds a client. The callback checks browser continuity before and after exchange. The server issues a 303 to a fixed local destination. Never forward the query or error body. An abandoned or failed exchange needs a new attempt. Initiations and management changes share limits of eight per browser and 60 per process per minute. Callback limits are ten and 60. Password checks retain the separate account security budget.

[Migration 0011](../../apps/api/migrations/0011_external_identity.sql) adds two constrained tables and four issuer entry points. It requires the guarded test database and a verified offline identity with a password. State is spent before exchange. A second transaction locks the account, checks the current identity or link session, consumes the private completion ticket and rechecks time. Unique keys serialize competing subjects. Superseded attempts cannot reattach to a replacement binding. External blocking controls new federation operations. Existing session invalidation still requires the established revocation path.

[Meeting authority](../security/AUTHORIZATION_MATRIX.md) remains separate. A new handle has no device or room attachment and cannot offer or accept delegation. Unlink, password replacement and account deletion end dependent authority. Password changes and reset remove all bindings. The isolated restore excludes provider bindings and attempts. Users would need independent sign-in and explicit relinking after a disaster.

## Provider configuration and live gates

There is no environment flag to activate providers. Normal loopback and production cannot use the fixture. A future release must separately review the test-only database restrictions, live provenance, transport, trusted secret injection and provider destination allowlist. Never promote trial rows or fixture keys.

| Provider | Required future configuration and acceptance |
| --- | --- |
| Google | Dedicated OAuth web client ID and secret, fixed origin and redirect. Request `openid email` per the [Google OIDC reference](https://developers.google.com/identity/openid-connect/reference). Discard email. Request essential `auth_time` for linking and enable it in client settings. Verify the [Google ID token](https://developers.google.com/identity/openid-connect/openid-connect) with the fixed Google key set, RS256, issuer, sole audience, presenter if supplied, subject, nonce, lifetime and access-token hash if present. Require authentication within the link attempt at whole-second precision. A picker or consent screen alone cannot qualify |
| GitHub | Dedicated sign-in-only OAuth App ID and secret. Use [web flow with S256](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), disable signup, request [no scope](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) and reject nonempty or missing granted scope. Read only the durable positive numeric ID from [authenticated GET /user](https://docs.github.com/en/rest/users/users#get-the-authenticated-user). The picker supplies no verifiable authentication time. Block linking. Only synthetic fixtures seed an existing GitHub binding |

Exact test return URLs are `http://127.0.0.1:5217/api/v1/auth/callback/google` and `http://127.0.0.1:5217/api/v1/auth/callback/github`. A future trusted origin must register the corresponding exact path with HTTPS. For example, on the reserved example domain the registrations would be `https://meet.example/api/v1/auth/callback/google` and `https://meet.example/api/v1/auth/callback/github`. No real domain is configured. Derive neither origin nor destination from request parameters or forwarded headers.

- **High · live qualification.** Keep providers off pending real consent and denial, callback URI matching, enforced PKCE including wrong verifier rejection, signed Google freshness, key rotation, private GitHub profiles, revoked grants, scope carryover, redirects, cross-site cookies and query redaction across the whole stack. A missing proof fails closed. Require independent review before any GitHub linking.
- **High · operations.** A revoked grant prevents new sign-in when the provider rejects the exchange or profile request. No asynchronous provider event feed terminates previously issued sessions. Prove suspension with global invalidation, compromise notifications, independent restore protection and deletion evidence. Local unlink removes local authority. Manage upstream grants separately.
- **Medium · availability.** A process restart loses in-memory CSRF continuity. Only one outstanding flow cookie per browser is supported. Expired rows require [bounded maintenance](../engineering/DATABASE_DEVELOPMENT.md). Test shared abuse controls and outages before multi-instance use. Preserve an invitation in memory by using the local sign-in flow on invitation pages. Passkeys remain Stage 2.5C-2.

## Evidence

- Frozen offline installation passed. Registry integrity matched the lock. `pnpm audit --json` returned zero advisories. API-only allowlist restricts jose to the provider module. The build scan found no server secrets, private configuration or provider SDK in browser assets.
- `pnpm check` passed strict TypeScript, Biome lint and format, 66 unit and 2 integration tests, and the production builds. The final isolated `pnpm test:db` passed 63 tests in 16.81 s. **131 automated tests passed, zero failed or skipped.** A focused failure exposed ambiguous cancellation handling. Spending state and discarding the completion ticket now distinguishes a valid cancellation from replay.
- [Unit tests](../../tests/external.test.ts) exercise disabled operation, callback ambiguity, cryptographic verification, wrong claims, PKCE mismatch, grant rejection and missing user IDs. [PostgreSQL tests](../../tests/database/external.ts) cover CSRF, mixed providers and browsers, stale sessions and rotation, expiry, interrupted completion, simulated timeout, conflicts, rollback, concurrent state claims, duplicate linking, no email merge, recovery and deletion. Existing authorization, final-seat, guest and moderation regressions passed.
- PostgreSQL 18.7 verified the ten baseline migrations, then all eleven and exact role surface, including after the guarded logical restore. Five runtime and fifteen issuer functions, no direct table grants. Restore checks found zero bindings or attempts. No existing development or test database was migrated or reset.
- [Chrome --external workflow](../engineering/TESTING_STRATEGY.md) passed registration, synthetic verification, dialog cancellation and focus return, Google linking and consent cancellation, both provider logins, cleaned addresses, unlink, password recovery and keyboard deletion. Verification covered five sizes and both themes. Provider controls received representative 320, 390 and 768 px checks. The harness used a private profile, loopback consent and fake endpoints. No screenshots retained. Profile, listener and disposable PostgreSQL trial were removed.

## Measurements

Apple M1, 8 GB. One local query-count sample per operation. Counts include begin, guard, commit and connection cleanup for each transaction. No provider latency, browser navigation or SQL function internals are included.

| Operation | Application statements / driver calls | One sample ms |
| --- | ---: | ---: |
| Begin link including password check | 3 / 15 | 56.96 |
| Finish link | 2 / 10 | 10.77 |
| List | 1 / 5 | 1.48 |
| Begin sign-in | 1 / 5 | 1.52 |
| Finish sign-in | 2 / 10 | 4.44 |
| Unlink including password check | 3 / 15 | 56.61 |

In a separate trial, five synthetic callbacks per adapter measured GitHub median 1.15 ms (1.04–1.54) and Google median 1.90 ms (1.77–2.27). These observations do not predict live latency. Zero issuer clients were busy during the exchange probe and after each measured operation. Pool caps remain four runtime and two issuer clients. One binding row took 120 B. Cleanup retired 17 attempts in passes of 16, 1 and 0 over 5.01 ms.

[Delivery budgets](../engineering/PERFORMANCE_BUDGETS.md) passed. Per-asset gzip with pinned Node measured entry JavaScript 74,969 → 75,262 B, initial static sum 87,436 → 87,803 B and lazy external UI 2,151 B. Initial raw sum 284,283 → 285,461 B. The install, trial and browser resource guards passed. Free volume space measured 14,609,144 KiB initially and 14,526,936 KiB after disposal. The temporary trial measured 71,556 KiB before shutdown. Volume totals include unrelated activity.

## Manual staging inventory

41 files. Exclude the unchanged local edits to the agent instructions and all generated and ignored material.

```text
PROGRESS.md
README.md
apps/api/migrations/0011_external_identity.sql
apps/api/package.json
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/external.ts
apps/api/src/external.ts
apps/api/src/providers.ts
apps/web/src/account-ui.tsx
apps/web/src/account.tsx
apps/web/src/external.tsx
apps/web/src/recovery.tsx
apps/web/src/security.css
apps/web/src/security.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/DEPENDENCY_INVENTORY.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5C_1_EXTERNAL_AUTHENTICATION.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/DATA_CLASSIFICATION.md
docs/security/SESSION_SECURITY.md
docs/security/THREAT_MODEL.md
packages/contracts/src/external.ts
packages/contracts/src/index.ts
pnpm-lock.yaml
tests/boundaries.test.ts
tests/browser/verification.ts
tests/database/external.ts
tests/database/lifecycle.ts
tests/database/trial.test.ts
tests/external.test.ts
tests/provider-fixture.ts
tools/database.ts
tools/dev.ts
```

Suggested commit · `feat(auth): add Google and GitHub sign-in foundation and explicit account linking`
