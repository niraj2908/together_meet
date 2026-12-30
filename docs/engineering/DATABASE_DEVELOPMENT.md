# Local PostgreSQL operations

Use the [pinned workspace runtime](DEVELOPMENT_WORKFLOW.md) from the physical repository root. Diagnostics and `pnpm check` run independently. This is a single-user local trial using synthetic rows. Do not supply a URI or external credentials. Use a clean shell without `PG*`, `DATABASE_URL` or `NODE_PG_FORCE_NATIVE`. Keep the checkout path short, with no spaces, quotes, backslashes or commas. On macOS the absolute socket directory must fit in 88 bytes.

## Build once

Use the [resource policy](RESOURCE_STRATEGY.md). A cold build checks the PostgreSQL destination before download. Existing verified installations can be reused. Startup checks the cluster, data and WAL destinations. Migration also budgets for the measured database size. Require existing [build tools](https://www.postgresql.org/docs/18/install-requirements.html) including C compiler, GNU make, Flex, Bison, zlib headers, tar, curl and shasum. Do not run as root. The [build script](../../tools/build-postgres.sh) fetches the [18.7 source](https://www.postgresql.org/ftp/source/v18.7/) over HTTPS, verifies the pinned SHA-256 before extraction, and [builds](https://www.postgresql.org/docs/18/install-make.html) with two jobs under ignored `.cache/postgres`. ICU and readline are disabled for this UUID-based experiment. Repeating verifies the archive and tool versions. It does not update an existing installation. Review binary provenance, patch changes and data compatibility before a future upgrade.

```sh
node tools/resources.ts install
pnpm install --frozen-lockfile
pnpm db:build
pnpm db:up dev
pnpm db:migrate dev
pnpm db:verify dev
pnpm db:status dev
pnpm db:down dev
```

Every command after build requires exactly `dev` or `test`. First start initializes a dedicated directory, local credentials, roles, history and guard. Later starts reuse that environment. No TCP port is opened. Status checks the operator connection, server identity, private socket, data directory, configured local authentication rules and database size. Verify requires all migrations, a matching catalog and live runtime and issuer privilege queries. Neither command alters the schema. The Fastify health API reports only diagnostic service health. Authenticated lookups fail closed on database errors.

### Account development

On existing clusters, `pnpm db:migrate dev` provisions a distinct guarded `tm_issuer` login with a local mode-0600 secret and applies pending migrations through 0016. `pnpm db:verify dev` checks the grants. Use `pnpm dev` with `TM_DB_TEST` unset while the dev cluster runs. Use disposable synthetic addresses and unique test passwords only. Account rows persist across stops. Do not copy data, credential files or verifier backups into source control. For browser checks only, use `TM_DB_TEST=isolated pnpm dev` against a separately migrated test cluster. This does not install a delivery adapter. Any other explicit selector fails startup. Stop that listener before running the destructive test drill. Review the 24-hour unverified signup cutoff first. Migration 0010 enforces it immediately on sign-in and account session checks, including for pre-existing signups. Migration does not run the purge.

To retire expired sessions, run `pnpm db:clean-sessions dev` on the verified local cluster or specify `test` for isolated fixtures. This is an explicit maintenance operation with no HTTP endpoint or daemon. First retire up to 16 expired verification rows with a single indexed transaction and skip locked rows. Then process at most 16 session candidates, committing one candidate at a time. The session pass skips busy accounts, rechecks expiry under lock, clears the digest and fences affected meeting devices. The count can be zero while accounts are busy. Rerun later to catch skipped work or revoked rows whose last room reference was retired. No account, credential, meeting or invalidation history is deleted.

For instant and scheduled roots, `pnpm db:clean-meetings dev` processes up to 16 due rooms under the migration role. Use `test` with the isolated selector for synthetic trials. The command expires abandoned rooms and purges closed roots once 12 hours have elapsed from creation, preserving the creation retry fence for the maximum session lifetime. Cascades affect only that room’s temporary data. It also drops elapsed failure samples. Run session maintenance separately to release unreferenced sessions. No daemon runs. Production requires monitored purge within the retention target. Pending schedules use their start cutoff even when created weeks earlier. Apply `pnpm db:migrate dev` only to the intended guarded development cluster and confirm `pnpm db:verify dev` reports 19 migrations. The [audit](../reports/STAGE_02_5F_ENGINEERING_AUDIT.md) used an isolated trial only.

## Disposable integration trial

By default these commands use `.local-data/test`. **To preserve an existing test cluster**, open a dedicated shell and run the following before the sequence. Check that the generated destination is unused. Keep both variables in that shell through shutdown. Exit it before development. The optional suffix accepts exactly 16 lowercase hexadecimal characters, only with `test` and explicit isolation. The same private-directory and server identity checks still apply.

```sh
export TM_DB_TEST=isolated
TM_DB_TRIAL="$(node -p 'require("node:crypto").randomBytes(8).toString("hex")')" || exit 1
export TM_DB_TRIAL
test ! -e ".local-data/trial-$TM_DB_TRIAL" || exit 1
```

Run the following in the chosen shell. A fresh trial consumes a separate cluster. Prefer reusing a designated disposable test instance when its synthetic contents may be replaced.

```sh
pnpm db:up test
pnpm db:status test
pnpm db:migrate test
pnpm db:verify test
TM_DB_TEST=isolated pnpm test:db
pnpm db:verify test
pnpm db:down test
```

**The opted-in suite destroys synthetic application rows in test.** It takes an exclusive local trial file, checks the test database, local marker, server, socket and operator, rebuilds only schema `tm` and clears its dedicated ledger. It terminates a fixture migration connection, restarts the test cluster and restores an in-memory logical archive. No fallback or skip. Run one trial at a time. Do not connect other processes to test. Run down even after a failed trial. Normal down waits for a fast stop, rolls back in-flight transactions and preserves storage. Never remove a development directory as routine cleanup.

## Account maintenance

`pnpm db:clean-accounts test` runs one bounded pass using the migration role. Run it only on the intended disposable database. It can **permanently delete unverified signups aged 24 hours or more**. It retires up to 16 expired recovery records, 16 external attempts, 16 passkey challenges and 16 eligible restore markers, then processes up to 16 expired accounts or residual UUIDs in separate transactions. Busy accounts are skipped. Room references defer another attempt for one hour. Repeat after contention or room purge. An empty batch alone cannot certify erasure. Session and verification cleanup remains separate.

For any future operational use, schedule monitored retries, retain current markers independently and confirm that no restorable copy exceeds seven days before retiring markers. Block recovery if the latest marker set is missing or inconsistent.

## Migrations and failure recovery

1. Add a contiguous `NNNN_name.sql` under `apps/api/migrations`. Use lower-case names and one reviewed transactional DDL statement per block. Separate blocks with a line containing `-- next`. Fix ownership and grants explicitly. The extended protocol rejects multiple statements per block. Concurrent indexes and nontransactional maintenance need a separate reviewed procedure. No application-start migrations.
2. The [runner](../../apps/api/src/database/migrations.ts) serializes with a transaction advisory lock, checks the exact ledger prefix and SHA-256 of each file, compares the latest catalog digest, then applies all pending blocks and ledger entries in the same transaction. A crash before commit rolls everything back. After an uncertain outcome run verify before deciding whether to rerun migrate. Correct only **unapplied** SQL. Use a forward migration for an applied change.
3. `pending_migrations` requires review then migrate. On `migration_checksum`, `migration_history` or `schema_drift` stop writes, compare trusted release files, grants and DDL with an isolated rebuild, and reconcile through a reviewed recovery plan. Never rewrite a ledger to silence drift. Fingerprints include columns, defaults, relation ACLs, constraints, indexes, user triggers and functions in `tm`. Cluster roles, data corruption and arbitrary operator tampering require independent checks.
4. Missing binaries require build. For unavailable sockets check the chosen environment, free space, permissions and status. Do not force-start through a stale PID, trial lock, partial bootstrap or identity mismatch. Have the owner establish that no trial or server is active and verify the exact private directory before recovery. Preserve that directory for investigation. A lost local credential requires controlled reprovisioning. Never relax authentication or redirect to another database.

A routine restart preserves deadlines, operations and revocations. The [logical recovery drill](../../tests/database/trial.test.ts) exercises a different procedure.

1. Hold services offline. Rebuild a clean database from reviewed migrations and verify privileges. Use a trusted current `tm.account_fence` export separate from the older [data-only archive](https://www.postgresql.org/docs/18/app-pgdump.html) of accounts, addresses and password credentials. Restore the markers first. Never import passkey owners, public credentials, challenges, provider bindings, authorization attempts, sessions, proofs, devices or rooms.
2. As migration owner, run `SELECT tm.reconcile_restored_identity()` in batches of 16 until zero. It rejects live authority, deletes marked identities and removes superseded verifiers before advancing their epochs. These accounts require independent re-enrollment. Never manufacture a session or re-enable the old password.
3. Check survivors, suppressed credentials, empty live tables, schema and ACLs before reopening. The trial holds the separate export in memory. Production requires independently durable encrypted markers, evidence of freshness, monitored retention and a fail-closed recovery procedure.
