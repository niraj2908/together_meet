# Resource strategy

## Developer workstation

Use the pinned local runtime and the existing package store. Measure with `df -k .` and `pnpm resources:report` before and after significant changes. The report counts allocated blocks and apparent bytes once per hard-linked file. It reads metadata only, skips other mounts and does not follow links. APFS clones and snapshots can share blocks. A volume change also includes other writers and swap.

[Preflight](../../tools/resources.ts) requires available bytes ≥ estimated new data + scratch + safety. Safety is the emergency floor plus operation-specific concurrent activity. Equality passes. The floor is 4 GiB locally. On this 8 GB unified-memory workstation we allow 2 GiB for OS and swap emergencies plus 2 GiB for volume fluctuations. The [earlier review](../reports/STAGE_02_2C_1_ACCOUNT_SECURITY.md) saw about 1.45 GiB variation. This is a conservative planning allowance, never a prediction of peak swap. One heavy job at a time is assumed.

| Work | New MiB | Scratch / WAL MiB | Concurrent MiB |
| --- | ---: | ---: | ---: |
| Existing stopped database | 16 | 128 | 256 |
| New cluster | 96 | 192 | 256 |
| Migration | 64 + 3 × measured database MiB | 256 | 256 |
| Session cleanup | 8 | 128 | 256 |
| PostgreSQL regression and recovery | 128 | 512 | 512 |
| Cold PostgreSQL compilation | 320 | 512 | 512 |
| Frozen dependency installation | 384 | 384 | 512 |
| Production build | 8 | 64 | 256 |
| Browser review | 64 | 128 | 512 |
| Loopback tests | 0 | 32 | 128 |
| Unit tests | 0 | 8 | 64 |
| Read-only verification | 0 | 0 | 0 |
| Future model | archive + expanded | expanded | 512 |

The [native build](../reports/STAGE_02_1_DATABASE_FOUNDATION.md) occupied 272 MiB. [Local samples](../reports/STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md) showed a 46 MiB new cluster, 32 MiB WAL after regression, about 336 MiB for dependencies and store together, sub-MiB output and a few MiB per fresh Chrome profile. Estimates round up, allow archive extraction and temporary copies and leave several observed WAL sets for recovery. Migration scales with the actual database to allow a rewrite, index rebuild and associated WAL. Short tests write little by design. Measure again for larger fixtures, concurrent workloads or changes to retention. Raise the estimate for bulk DDL or exceptional WAL volume before proceeding.

## Operation

- Before installation run `node tools/resources.ts install` from the physical root. Workspace install scripts stay disabled. Reuse verified tools. Use `pnpm resources:check` for the default build estimate or supply `unit`, `integration`, `browser`, `install`, `db-build`, `db-up dev`, `db-up test`, `db-test` or `verify`. For a future model use `pnpm resources:check model <archiveMiB> <expandedMiB>` with positive integers rounded up for the intended local cache. No download is performed.
- Cold native compilation, cluster initialization or restart, migration, cleanup, database regression and production build enforce preflight automatically. An already running server is checked for identity and readiness. Unit and loopback estimates are advisory for planning. Read-only status, verification and shutdown remain available under pressure. A cached native build still checks archive integrity and tool versions.
- Use writer-available blocks on each target or its nearest existing parent. Use the least available result across destinations, including cluster data and WAL. Keep caches, temporary browser profiles and outputs inside the checkout. Unknown capacity or unsafe paths block guarded writes. Errors give operation, available bytes, additional bytes, safety and shortfall or indicate unknown values. Recheck permissions and available capacity before retrying. Continue independent lightweight work.
- Preflight cannot reserve blocks. Sample free space, memory pressure and swap during long runs. Pause optional work on sustained pressure. Keep one browser, one test worker and at most two native build jobs. Avoid duplicate checkouts, VM overhead and unrelated background services. Keep logs terse and bounded per run, retain useful evidence and close owned processes. Preview ownership and inspect for live processes, links and mounts before removing any current-run temporary directory. Never purge by age, size or pattern. No automatic cleanup of existing caches, credentials or databases.

## Hosted CI and production

The disposable [hosted runner](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) uses a 2 GiB emergency floor only in the exact Linux GitHub-hosted workspace outside production. This retains the previous CI startup minimum and more than 3 GiB total for native compilation. Both jobs preflight installation. Self-hosted, unknown and production contexts retain the full local floor. Never override environment identity to gain headroom.

Production requires separate measured volume and failure budgets for WAL, backups, recovery, concurrent writes, temporary files and alarms. Validate restore under load and retain durability and security settings. Review capacity and costs before provisioning. Browser constraints are independent. See [performance budgets](PERFORMANCE_BUDGETS.md) and [adaptive client architecture](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md).
