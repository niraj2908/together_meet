# Stage 2.2C-1R · Resource efficiency and account security closeout

19 December 2026 · `main` at `11a2f6f` · Apple M1, 8 GB · Node 26.15.1, pnpm 11.29.1, PostgreSQL 18.7 and Chrome 159.0.8154.108. The 27 existing [account security changes](STAGE_02_2C_1_ACCOUNT_SECURITY.md) were retained. No dependency, lockfile, hosting, paid service or Git write. Additional spend ₹0.

## Decision

A blanket 15 GiB reserve stalled verification at 14.25 GiB free. Startup tested 15.5 GiB on the checkout even for an existing cluster. Native compilation tested more than 16 GiB even when the installation was cached. The new [policy and rationale](../engineering/RESOURCE_STRATEGY.md) replace those active rules in tools, instructions and ADR-0005. Historical reports describe their original conditions.

The [guard](../../tools/resources.ts) measures destinations and sums incremental work, scratch, concurrent writes and an emergency floor. Local examples require 4,496 MiB to start a stopped database, 4,640 MiB to initialize, 5,248 MiB for regression and 4,424 MiB to build the workspace. The separate hosted floor is restricted to the exact hosted environment. A pure injected 14.25 GiB measurement passed all four, native compilation, install, browser and the measured dev migration. A one-byte deficit fails, as does unknown capacity for guarded writes. No real space was consumed to simulate pressure.

## Allocation

`df -k .` reported 17,036,740 KiB free before and 16,994,888 KiB after. Volume fluctuations include unrelated writers. `pnpm resources:report` measured the checkout before and after verification including ignored files. Units are KiB. Each pair is allocated / apparent. It skipped 253 duplicate hard links and zero other mounts. Physical exclusivity cannot be inferred on APFS.

| Category | Before | After |
| --- | ---: | ---: |
| Source, docs and other files | 864 / 595 | 928 / 635 |
| Git metadata | 1,568 / 514 | unchanged |
| Runtime binaries and package manager | 168,464 / 167,347 | unchanged |
| Runtime archives | 62,896 / 62,891 | unchanged |
| Dependencies | 173,328 / 164,565 | unchanged |
| pnpm store | 170,372 / 162,211 | unchanged |
| PostgreSQL installation | 33,476 / 29,810 | unchanged |
| PostgreSQL source and build | 243,748 / 222,922 | unchanged |
| Development cluster | 64,656 / 64,412 | 64,704 / 64,428 |
| Existing test cluster | 67,440 / 67,244 | unchanged |
| Build output | 340 / 296 | 376 / 321 |
| Existing browser profiles | 22,172 / 21,349 | unchanged |
| Screenshots | 5,840 / 5,802 | unchanged |
| Logs | 508 / 435 | unchanged |
| Other project caches | 57,100 / 56,777 | unchanged |
| Total | 1,072,772 / 1,027,163 | 1,072,920 / 1,027,245 |

The frozen install reused the workspace. `pnpm db:build` verified the cached archive and executables. No second checkout, browser download or retained trial copy. A separate marked trial grew from 47,148 KiB at initialization to 48,176 after migration, 65,748 after regression (32,768 WAL) and 66,304 after Chrome. The stopped trial occupied 66,140 KiB. After a dry inventory and shutdown, ownership, socket, PID and lock checks, only this run’s private trial, temporary harness and profiles were removed. Older evidence and both existing clusters remain. No general cleanup command was added because project location alone cannot establish ownership.

## Browser and development

[Delivery targets](../engineering/PERFORMANCE_BUDGETS.md) use decimal bytes. Vite 8.4.4 production assets were measured with Node `gzipSync` on the original in-memory build and final disk output. Sizes count each initial static file once. They exclude HTTP framing and dynamic responses.

| Production asset | Original raw / gzip | Final raw / gzip |
| --- | ---: | ---: |
| Entry JavaScript | 244,240 / 75,758 | 232,650 / 72,728 |
| CSS | 13,417 / 4,017 | unchanged |
| HTML | 518 / 317 | 518 / 318 |
| Coast, conversation and mark SVGs | 4,063 / 1,611 · 4,674 / 1,396 · 658 / 330 | unchanged |
| Initial static gzip sum | 83,429 | 80,400 |
| Account security, deferred | included in entry | 9,384 / 3,337 |
| Diagnostics, deferred | included in entry | 4,988 / 2,247 |

Route splitting reduces initial bytes and adds requests when those views open. A failed import offers a reload. The small common stylesheet preserves live updates. Unchanged validated session lists reuse previous state. The development supervisor serializes restarts and coalesces changes during teardown. One in-memory build is published at a time. Live update streams are capped at eight, slow subscribers are removed and shutdown clears subscriptions.

- Fresh Chrome loopback sign-in used nine requests on both runs, including one open update stream. Completed transfer including headers fell from 274,517 to 261,210 B (4.85%). Uncompressed script bodies fell from 246,388 to 233,081 B. This includes development code. Production wire compression was not tested. Both measured paths fit the initial targets.
- Both visits had 42 elements. Single first-contentful-paint samples were 276 and 196 ms, heap samples 1,874,412 and 1,879,188 B and temporary profiles 3,444 and 3,384 KiB. App-managed storage measured zero, with no Web Storage entries, IndexedDB databases or Cache Storage entries. HttpOnly cookie transport remains necessary. Eight repeated settings visits showed 161 listeners at both samples and post-GC heap of 1,849,040 then 2,050,092 B. These short samples cannot establish a timing improvement or exclude retention.
- Simulated 4× CPU slowdown, 180 ms latency, 150,000 B/s throughput, reduced motion, denied script storage and 320×650 viewport passed registration through settings in 3.63 s including harness waits. Separately verified offline recovery, 400 ms delayed response with navigation away, keyboard diagnostics refresh and repeated navigation.
- Two isolated cookie stores exercised sign-in, list ownership, single and bulk revocation, password confirmation, forced sign-out, old password rejection, new password login, global sign-out and back navigation. Keyboard focus, Tab and Escape worked. No script errors, external destinations or horizontal overflow observed. Light and dark at 320×650, 390×844, 768×1024 and 1440×900 plus dark settings and both dialog checks at 1280×800. Seven prior unchanged visual references remain in ignored `.cache/security-review/` (640 KiB). Browser and test listeners exited.

## Verification

| Check | Observed result |
| --- | --- |
| `pnpm check` | Type checks, Biome lint and formatting, 36 unit tests including five resource cases, two loopback tests, contracts/API emit and on-disk web build passed. Zero failed or skipped. Loopback checked stream saturation, second-process denial and port release |
| `pnpm audit --json` | Zero advisories across 144 reported dependencies. No server-only credential or database markers found in web assets |
| [Isolated trial](../engineering/DATABASE_DEVELOPMENT.md) | New dedicated test instance initialized in 1,811 ms. Six migrations applied in 575 ms. Verified catalog and restricted roles before and after regression. `pnpm test:db` passed 28 including the parent, zero failed or skipped in 5.65 s. Command high-water RSS 191.25 MiB excludes aggregate server and browser cost |
| Session guarantees | Checked session ownership and ordering, malformed requests, origin and CSRF, expired and revoked authority, password changes racing login and each other, rollback, both rotation/revocation orders, meeting invalidation, cleanup, pool isolation and unavailable database behavior |
| Admission and recovery | Twelve final-seat contests alternated winners with observed waits, 5.51–9.76 ms barrier through commit. Restart 148.21 ms, synthetic archive 3,303 B, rebuild and restore 85.29 ms, 56 durable survivors. An additional running probe took 35 ms, stopped-cluster startup 158 ms and verification 61 ms before shutdown |
| Development | After isolated proof the guarded migration command applied 0006 on the existing 8,525,503 B database in 68 ms. `pnpm db:verify dev` passed six migrations and both restricted roles in 37 ms. Runtime retains two function grants and issuer has seven. Aggregate counts for accounts, emails, credentials, sessions and rooms were unchanged. No development reset or cleanup. The pre-existing development server remains running |

**Remaining risks.** High for public deployment due to loopback transport, issuer trust and unverified mailboxes. Medium for process-local limits, stale displays until revalidation and concurrent volume growth after preflight. Use the [account report](STAGE_02_2C_1_ACCOUNT_SECURITY.md) for details. Hosted CI, other browser engines, physical low-end devices, long-duration memory behavior and media capacity remain unverified. [Adaptive client requirements](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md) are future work.

## Exact manual staging inventory

45 paths relative to the root, 32 modified and 13 new. These are review groups. The shared files mix both changes and require hunk review for separate commits. In particular the lazy entry imports the new account UI helper. Keep the helper with its consumers and test each assembled change. Exclude ignored output and local state.

### Account security only · 14

```text
apps/api/migrations/0006_account_security.sql
apps/api/src/app.ts
apps/api/src/auth.ts
apps/api/src/database/accounts.ts
apps/web/src/security.css
apps/web/src/style.css
docs/architecture/DATABASE_SCHEMA.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATABASE_ACCESS_CONTROL.md
docs/security/SESSION_SECURITY.md
packages/contracts/src/auth.ts
tests/auth.test.ts
tests/database/auth.ts
tests/database/security.ts
```

### Resource efficiency only · 18

```text
.github/workflows/check.yml
AGENTS.md
apps/api/src/database/config.ts
apps/web/src/diagnostics.tsx
apps/web/src/main.tsx
docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md
docs/architecture/decisions/ADR-0005-database-engine.md
docs/engineering/DEVELOPMENT_WORKFLOW.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/RESOURCE_STRATEGY.md
docs/reports/STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md
tests/integration/workspace.test.ts
tests/resources.test.ts
tools/build-postgres.sh
tools/cluster.ts
tools/resource-report.ts
tools/resources.ts
tools/watch.ts
```

### Shared changes · 13

```text
PROGRESS.md
README.md
apps/web/src/account-ui.tsx
apps/web/src/account.tsx
apps/web/src/security.tsx
docs/architecture/REPOSITORY_STRUCTURE.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_2C_1_ACCOUNT_SECURITY.md
package.json
tests/database/trial.test.ts
tools/database.ts
tools/dev.ts
```

Suggested human commits

- `feat(auth): add account security and revocable device sessions`
- `perf: introduce operation-aware resource budgets and lightweight development`
