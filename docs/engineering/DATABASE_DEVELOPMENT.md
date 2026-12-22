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

On existing clusters, `pnpm db:migrate dev` provisions a distinct guarded `tm_issuer` login with a local mode-0600 secret and applies pending migrations through 0009. `pnpm db:verify dev` checks the grants. Use `pnpm dev` with `TM_DB_TEST` unset while the dev cluster runs. Use disposable synthetic addresses and unique test passwords only. Account rows persist across stops. Do not copy data, credential files or verifier backups into source control. For browser checks only, use `TM_DB_TEST=isolated pnpm dev` against a separately migrated test cluster. This does not install a delivery adapter. Any other explicit selector fails startup. Stop that listener before running the destructive test drill.

To retire expired sessions, run `pnpm db:clean-sessions dev` on the verified local cluster or specify `test` for isolated fixtures. This is an explicit maintenance operation with no HTTP endpoint or daemon. First retire up to 16 expired verification rows with a single indexed transaction and skip locked rows. Then process at most 16 session candidates, committing one candidate at a time. The session pass skips busy accounts, rechecks expiry under lock, clears the digest and fences affected meeting devices. The count can be zero while accounts are busy. Rerun later to catch skipped work or revoked rows whose last room reference was retired. No account, credential, meeting or invalidation history is deleted.

For local instant rooms, `pnpm db:clean-meetings dev` processes up to 16 due rooms under the migration role. Use `test` with the isolated selector for synthetic trials. The command expires abandoned rooms and purges closed instant rooms once 12 hours have elapsed from creation, preserving the creation retry fence for the maximum session lifetime. Cascades affect only that room’s temporary data. It also drops elapsed failure samples. Run session maintenance separately to release unreferenced sessions. No daemon runs. Production requires monitored purge within the retention target.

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

## Migrations and failure recovery

1. Add a contiguous `NNNN_name.sql` under `apps/api/migrations`. Use lower-case names and one reviewed transactional DDL statement per block. Separate blocks with a line containing `-- next`. Fix ownership and grants explicitly. The extended protocol rejects multiple statements per block. Concurrent indexes and nontransactional maintenance need a separate reviewed procedure. No application-start migrations.
2. The [runner](../../apps/api/src/database/migrations.ts) serializes with a transaction advisory lock, checks the exact ledger prefix and SHA-256 of each file, compares the latest catalog digest, then applies all pending blocks and ledger entries in the same transaction. A crash before commit rolls everything back. After an uncertain outcome run verify before deciding whether to rerun migrate. Correct only **unapplied** SQL. Use a forward migration for an applied change.
3. `pending_migrations` requires review then migrate. On `migration_checksum`, `migration_history` or `schema_drift` stop writes, compare trusted release files, grants and DDL with an isolated rebuild, and reconcile through a reviewed recovery plan. Never rewrite a ledger to silence drift. Fingerprints include columns, defaults, relation ACLs, constraints, indexes, user triggers and functions in `tm`. Cluster roles, data corruption and arbitrary operator tampering require independent checks.
4. Missing binaries require build. For unavailable sockets check the chosen environment, free space, permissions and status. Do not force-start through a stale PID, trial lock, partial bootstrap or identity mismatch. Have the owner establish that no trial or server is active and verify the exact private directory before recovery. Preserve that directory for investigation. A lost local credential requires controlled reprovisioning. Never relax authentication or redirect to another database.

A routine restart keeps deadlines, operations and revocations. For the [recovery drill](../../tests/database/trial.test.ts), hold services offline, use a custom [data-only dump](https://www.postgresql.org/docs/18/app-pgdump.html) of synthetic accounts, addresses and password credentials, rebuild from reviewed migrations, restore in one transaction, replay independent deletions and verify survivors, schema, ACLs and zero live authority before reopening. The test marker is in process memory. A production recovery service needs durable encrypted deletion records and separate infrastructure. Stage 2.2A adds migration 0004. Recheck runtime grants after migrating. Do not manufacture account sessions for existing rooms. Retire legacy unbound devices or require trusted reauthentication and explicit room binding. The restore excludes `tm.account_session` and room devices.
