# Stage 2.5D-3 · In-meeting session continuity

28 December 2026 · Local control plane on baseline `9f250f3` · ₹0

## Decision

Previously the room device retained the original account idle cutoff, and delegation depended on the original password login. [0016](../../apps/api/migrations/0016_meeting_continuity.sql) separates explicit 30-minute idle rotation from optional five-minute proof for the current room. The 12-hour account and 40-minute meeting limits remain fixed. [Session security](../security/SESSION_SECURITY.md) describes the POST and lock order. The existing watch carries caller-specific deadlines. No extra polling, credential persistence, media or dependency changes.

Both paths rotate the cookie and CSRF after database success. The same session ID and room device retain the seat, assignment and role. A restricted creator still needs the host cookie and separate host activity. Meeting proof requires a verified local password session and cannot authorize account settings. A refreshed account cannot resume a removed membership.

## Evidence

- Frozen offline installation reused the pinned workspace. `pnpm check` passed type checking, lint, format, 74 unit tests, two integration tests and the production build. The browser output scan found no server database symbols or private key markers.
- `pnpm test:db` passed 91 tests including the existing contention, account lifecycle, restore and breakout cases. PostgreSQL 18.7 verified all 16 migrations and grants for five runtime and 21 issuer entry points. Total 167 passed, zero skipped or failed. Development data and its ledger were untouched. Apply the [guarded migration](../engineering/DATABASE_DEVELOPMENT.md) before local use.
- [Controlled time](../../tests/database/continuity.ts) exercised 160 host observations 15 simulated seconds apart, one explicit rotation, continued access one millisecond before the deadline and expiry at equality. Separate tests cover idle, absolute and password boundaries, replay, rollback, conflicting logout orders, stale removal, closure, passkey and federation denial, preserved breakout placement, invalidated transfer offers and fresh ownership handoff.
- [Chrome](../engineering/TESTING_STRATEGY.md) used isolated synthetic sign-ins with ages advanced in PostgreSQL. An early run exposed stale actions immediately after renewal. Actions now wait for an authoritative snapshot. Final `--transfer` passed with a sibling tab, keyboard cancellation, idle renewal, dual password proof, offline recovery, reload, transfer and exit at representative widths 320–1440 px. The observed online-to-enabled action delay was 80 ms in one run including harness polling. `--breakouts` also passed panel isolation, distribution, rejoin and return. No personal credentials, captures or persistent browser profiles were needed.

## Local measurements

Five sequential synthetic accounts, one live host per room, private socket, existing four-runtime and two-issuer pools. A counting wrapper forwarded actual service queries. Values exclude UI, network and the following room sync. Each application query here ran in a guarded transaction with additional begin, marker, commit and pool cleanup statements. Counts exclude work inside PostgreSQL functions.

| Action | Service elapsed ms, in order | Application SQL calls | Request JSON bytes |
| --- | --- | ---: | ---: |
| Stay signed in | 14.01, 7.29, 5.05, 5.45, 5.98 | 2 | 118 |
| Confirm password | 65.72, 110.14, 53.86, 53.19, 50.71 | 3 | 175 |

Password request size uses a synthetic UUID passphrase. Two competing injected HTTP renewals completed in 9.5 ms with one winner. One injected password confirmation took 54.4 ms with 153 response body bytes. The duplicate and rollback database barriers took 7.6 and 4.3 ms. No clients remained checked out. An early HTTP race returned an unexpected failure when the overlapping fixture and HTTP pools could request four connections against a three-connection issuer limit. Running HTTP before the two-client contention fixture preserved the limit.

[Delivery](../engineering/PERFORMANCE_BUDGETS.md) grew by 93 B on initial load and 970 B for deferred meetings, gzip. The check command reported 515,211,264 B maximum RSS. Available space sampled at 14.50 GiB before work and 14.48 GiB after cleanup includes other workstation activity. The stopped disposable trial occupied 74,156 KiB before removal.

## Open gates

- High before deployment — confirm real elapsed continuity under sleep, delayed cookie delivery, process failure and distributed revocation. A lost replacement cookie can require login. No grace extension, overlap token or automatic replay.
- Medium — verify cross-browser locking fallback and mobile suspension on physical devices. A missed idle prompt, absolute cutoff or expired contact lease can still interrupt a meeting. Local samples establish no fleet latency or media capacity guarantee.

## Manual staging inventory

Exclude the pre-existing local agent instructions. No Git writes.

```text
PROGRESS.md
README.md
apps/api/migrations/0016_meeting_continuity.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/continuity.ts
apps/web/src/account-ui.tsx
apps/web/src/account.tsx
apps/web/src/live.ts
apps/web/src/meetings.tsx
apps/web/src/participants.tsx
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/MEETING_LIFECYCLE.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_5D_3_SESSION_CONTINUITY.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
packages/contracts/src/auth.ts
packages/contracts/src/control.ts
tests/browser/transfer.ts
tests/browser/verification.ts
tests/control.test.ts
tests/database/continuity.ts
tests/database/instant.ts
tests/database/trial.test.ts
tools/database.ts
```
