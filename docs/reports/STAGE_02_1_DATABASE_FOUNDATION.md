# Stage 2.1 · PostgreSQL foundation

2026-12-18 · Local verification complete for human review. **36 of 36 contested final seats** yielded one reservation and one capacity refusal at exactly 100 distinct occupants or valid holds. This proves the tested admission interleavings on one primary. It provides no real-person, network, video or production throughput measurement.

## Baseline and scope

The physical checkout matched the Git root on clean `main` at `b75c63f44f009ceb0e208c2b4e1448fd21ef95a9`, matching local `origin/main` for `niraj2908/together_meet`. The frozen workspace and `pnpm check` passed before edits. Stage 2.0 policies, shared contracts, diagnostic endpoints, browser code, historical reports and proposed [authentication strategy](../architecture/decisions/ADR-0007-authentication-strategy.md) remain intact. No Git writes, deployment, billing, OAuth setup, media or authentication implementation.

No usable native binary or cached compatible PostgreSQL image was found in the checked locations. A new Compose service would need an image, VM resources and separate lifecycle controls. Chose a project-local ARM64 build of [supported 18.7](https://www.postgresql.org/support/versioning/) from upstream source. The build verified SHA-256 and the executable architecture. Separate development and test clusters use private Unix sockets, SCRAM, independent credentials and random installation markers. No network listener, global packages or Docker changes. Incremental spend ₹0.

The [driver review](../engineering/DEPENDENCY_INVENTORY.md) admitted pg 8.23.1 and development declarations 8.23.1 only in the API workspace. The lock gained 14 registry entries without replacing earlier versions. Node 26.15.1, pnpm 11.29.1 and TypeScript 7.0.2 passed locally. The [schema](../architecture/DATABASE_SCHEMA.md) uses one room-person membership for the seat and composite keys for identity, invite and device scope. A generated 40-minute deadline and unique host cannot be replaced by runtime commands. The [role model](../security/DATABASE_ACCESS_CONTROL.md) separates no-login owner, migration writer, runtime executor and local operator.

## Database evidence

Three consecutive final runs of `TM_DB_TEST=isolated pnpm test:db` on the M1. Each reported 12 child tests plus their parent, 13 passed, zero failed or skipped. Durations were 2.230, 2.207 and 2.234 seconds. Counts below cover that series only. Every coordinated race used distinct PostgreSQL backend PIDs and an observer of `pg_blocking_pids`. The [transaction protocol](../architecture/TRANSACTION_PROTOCOL.md) explains the device and room lock order, fresh reads after waiting and deferred grant check.

| Scenario | Repetitions | Observed invariant |
| --- | --- | --- |
| A · two candidates at 99 | 36, 18 per order | 36 waits observed, first holder won, second received `capacity_full`. Exactly 100 rows and 100 distinct people each time. No busy application clients |
| B · duplicate principal | 12 | Six same-key and six different-key pairs returned identical holds. Host plus one seat. Changed subject with the first key conflicted |
| C · rollback at 99 | 9 | First write rolled back. Second won, one operation survived, 100 people |
| D · expire behind lock | 3 | Waited 453.74, 452.98 and 452.22 ms through a 450 ms remaining budget. Closed with zero seats. Terminal restart denied |
| E · lock versus approval | 6 | Both orders ended with one host. A later lock cancelled the pending approval |
| F · removal versus resume | 6 | Removal first denied resume. Resume first invalidated the old removal revision. Removal at the new revision blocked stale access |
| G · revoke invite versus redeem | 6 | Either order left no grant usable for first connection |
| H · expired hold | 3 | Forced fixture expiry by database time. Rollback preserved the pending row. Repeated sweep released one seat, old retry stayed stale, replacement reached 100 |
| I · companion | 3 | Paired device passed the eligibility check. Host and participant still used two seats |
| J · two rooms | 3 | Second room reserved before the first released its lock |
| K · restart and logical recovery | 3 | Deadline, removal, two invalidations and revocation survived stop/start. Recovery details below |
| L · interrupted delivery | 3 | Deliberately lost the result after a real commit. Same-key recovery returned the original hold exactly once per seat. Revoking either subject or issuer prevented reuse |

The test protocol uses real transactions. SQLSTATE fault injection separately verified complete retries for `40001` and `40P01` and exhaustion at three attempts. A real 40 ms lock timeout returned `55P03`. No automatic retry follows an uncertain commit. The delivery fault covers loss after commit, without claiming a wire-level commit disconnect test. Reused backend PID showed cleared context. A killed migration backend rolled back DDL. Pool busy counts reached zero and closing twice succeeded.

**Corrections from review.** The initial expiry fixture attempted a direct runtime row lock and received the expected privilege denial. It now holds a lock through an authorized command. A new regression then reproduced a grant expiring after the write while commit was delayed. Migration 0003 adds deferred grant checks. All three final runs rejected that case with `TM001` and no operation left behind. The review also exercised stale waiting rows after upgrade, an observed clock rollback, host absence, locked reconnect, 30/15/60 second windows, cross-room references, revoked sessions, cleanup rollback and persistent removal evidence.

## Migration, privacy and recovery

The [runbook](../engineering/DATABASE_DEVELOPMENT.md) documents explicit commands, required local protections and recovery. The ordered runner used one transaction and advisory lock. Empty, concurrent, repeated, aborted, syntactically broken, pending, checksum-modified, missing-history and deliberately drifted cases behaved as expected. Concurrent runner pairs completed in 38.00, 35.03 and 35.02 ms. Upgrading the first two trial migrations with a fixture matched clean rebuilds. There is no earlier production schema or old production binary to validate. Verified runtime denials for schema alteration, privilege escalation, account reads, deadline updates, history mutation, helper calls and removal deletion.

Normal restart took 149.68, 144.24 and 142.92 ms. For disaster recovery the test operator exported only the synthetic account table, rebuilt the schema in the same isolated test database, restored data, then replayed an independent post-backup deletion before comparison. In-memory archive sizes were 1,918, 1,915 and 1,918 bytes. Rebuild through verification took 51.12, 50.67 and 50.98 ms. Each run ended with 39 surviving UUIDs, no deleted account, zero live rooms, members or devices, matching catalog and ledger, denied direct reads and no usable stale command. No archive written to disk. Final test database size 11,204,287 bytes. Both clusters stopped with PID files and sockets absent. Their private data remains available for reuse.

## Validation and resources

- `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` (23), `pnpm test:integration` (2), `pnpm build` and `pnpm check` passed. The browser JS asset name was unchanged. Static checks found no database markers in web output, import cycles or new cross-workspace imports. `pnpm audit --json` reported zero matches across 144 entries.
- `db:build` verified the local tools on repeat. Up, migrate, verify, status and down succeeded for both environments. Only test ran destructive trials. Absent opt-in, conflicting PG settings, bad environment name and an explicitly stopped server failed as intended. Repeated down succeeded. Local YAML parsing covered both jobs. Hosted GitHub Actions remains unexecuted until human publication.
- The last `pnpm check` ran with both clusters stopped. Reviewed tracked changes separately from new files. Checked 200 local Markdown references and 194 distinct HTTPS targets using the web reader and header requests. The loopback URL is local to development. Git configuration checksum was unchanged and no files were staged.
- Source archive 23,155,657 bytes. Build tree 272 MiB including 33 MiB installed. Root dependencies approximately 166 to 167 MiB, local store 166 MiB. Development cluster 47 MiB, test 67 MiB. Initial database size 7,829,183 bytes. First test startup with initialization approximately 4.07 s. Development initialization 857 ms, three migrations 35 ms. Free space sampled at 19.24 GiB before and 17.76 GiB after, above the 15 GiB reserve. Volume changes include unrelated filesystem activity.
- 8 GiB unified memory, 16 MiB shared buffers, 1 MiB work memory, 16 server connections, four runtime clients, two per maintenance pool. Test postmaster RSS samples 6,080 and 8,144 KiB exclude worker processes and do not measure peak memory.
- Five client queries on a successful single command by inspection, including begin, environment guard, one parameterized function call, commit and discard. The function runs multiple internal statements. Three warm end-to-end samples including the injected delivery failure took 1.79, 1.80 and 2.07 ms. The 36 final-seat barrier intervals ranged from 1.63 to 5.93 ms including observer and commit overhead. These observations cannot support latency percentiles or load claims.

## Release risks and next decision

| Severity for public use | Remaining gate |
| --- | --- |
| High | Server identity and device binding are synthetic. A shared runtime login cannot independently prove the actor. Require authentication, revocation, secure service credentials, encrypted remote transport and abuse controls before exposure |
| High | There is no provider cutoff, delivery worker or transport draining. Require fenced distribution, downstream expiry and reconciliation before real participants |
| High | Restore uses an in-memory deletion marker and a local logical rebuild. Require durable deletion replay, purge monitoring, encrypted rotation and recovery on independent infrastructure |
| Medium | Validate hosted Linux CI, Node 26 upstream support, peak memory, crash recovery, failover, independent clock enforcement, queue limits and sustained hot-room contention. Review SQL and pure policy together on every change |
| Low | The local source build depends on existing compiler tools and a short physical socket path. Installation caches and WAL consume persistent space |

Niraj Kumar Singh retains the acceptance decision on ADRs 0005 and 0006. Keep ADR 0007 proposed. Suggested Stage 2.2 scope for separate authorization is authenticated identity binding, device session lifecycle, invalidation and negative access tests. Review dependencies and privacy gates before adding providers or routes.

## Manual staging inventory

Only these 36 files are proposed. Preserve all ignored workloads and credentials locally.

```text
Modified
.github/workflows/check.yml
PROGRESS.md
README.md
apps/api/package.json
biome.json
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/architecture/REPOSITORY_STRUCTURE.md
docs/architecture/TECHNOLOGY_EVALUATION.md
docs/architecture/decisions/ADR-0005-database-engine.md
docs/architecture/decisions/ADR-0006-database-access.md
docs/architecture/decisions/README.md
docs/engineering/DEPENDENCY_INVENTORY.md
docs/engineering/RESOURCE_STRATEGY.md
docs/engineering/TESTING_STRATEGY.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
package.json
pnpm-lock.yaml
tests/boundaries.test.ts

New
apps/api/migrations/0001_admission.sql
apps/api/migrations/0002_commands.sql
apps/api/migrations/0003_lifecycle.sql
apps/api/src/database/config.ts
apps/api/src/database/meetings.ts
apps/api/src/database/migrations.ts
apps/api/src/database/pool.ts
docs/architecture/DATABASE_SCHEMA.md
docs/architecture/TRANSACTION_PROTOCOL.md
docs/engineering/DATABASE_DEVELOPMENT.md
docs/reports/STAGE_02_1_DATABASE_FOUNDATION.md
docs/security/DATABASE_ACCESS_CONTROL.md
tests/database/fixtures.ts
tests/database/trial.test.ts
tools/build-postgres.sh
tools/cluster.ts
tools/database.ts
```

Suggested Conventional Commit for the maintainer

`feat(api): enforce transactional meeting admission on isolated PostgreSQL`
