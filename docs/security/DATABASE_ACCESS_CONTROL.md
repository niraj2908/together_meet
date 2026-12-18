# Local database trust boundary

[Cluster setup](../../tools/cluster.ts) creates separate installations in ignored `.local-data/dev` and `.local-data/test` with databases `together_meet_dev` and `together_meet_test`. Each has a random 128-bit installation marker and independent random 256-bit login secrets. Directory mode 0700 and file mode 0600 are required. Credentials travel by private file or process input. No connection strings, password arguments, public listeners or SQL parameter logs. Keep server logs private. A user who controls the checkout can read all local roles. Separate operating system identities and secret delivery are required for deployment.

Local sockets use [SCRAM-SHA-256](https://www.postgresql.org/docs/18/auth-password.html). Host rules reject network connections. Local configuration rejects conflicting environment variables, unexpected roles, links, owners and modes. Each checkout checks the server version, database, login, Unix socket transport, cluster name and protected marker. A name match alone never authorizes reset. There is no remote connection mode. Future remote connections require a dedicated network path, TLS with CA and hostname verification, rotated credentials and a separate production configuration. Never carry the local socket settings to a network client.

| Role | Authority and limit |
| --- | --- |
| `tm_owner` | No login. Owns the database. Public database and public schema grants revoked |
| `tm_operator` | Isolated superuser for provisioning, identity checks, synthetic fixtures, test reset and recovery. Owns guard and history. Never an application login |
| `tm_migration` | Schema owner and trusted DDL writer. Read and append history, no update or delete. Can run maintenance under the [lock order](../architecture/TRANSACTION_PROTOCOL.md). Treat any migration as privileged code |
| `tm_runtime` | Connect, check guard, use `tm` and execute the exact command signature. No schema creation, temp objects, direct application reads or writes, role memberships, history access or superuser powers |

Revoke public execution by default for migration-created functions. [Security definer functions](https://www.postgresql.org/docs/18/sql-createfunction.html) run as the schema owner with an explicit catalog-first path and temporary schema last. Qualify every application object. Never execute dynamic SQL from a command. Denial tests exercise the real runtime role. Readiness checks the runtime grants, including helper denial.

The trial uses a restricted command interface. There are no direct runtime reads requiring row-level policies. RLS is deferred. All runtime callers can invoke the same command, and someone who compromises that role and obtains valid references could impersonate a session. Device authentication, request binding, anti-abuse limits and separate credentials for interview or tenant data are mandatory before exposure. No meeting credential should gain panel, editor sandbox or device-control access. Session variables never establish identity.

## Pool and incident handling

One application pool per process, maximum four clients. Separate maintenance pools allow two each. The local cluster allows 16 connections including operator and reserved headroom. Acquire and lock limits are 2 seconds each, idle pool, statement and idle-in-transaction limits 5 seconds each, whole transaction 12 seconds. Size for two competing clients and observation, then measure before adding replicas. Never perform remote I/O while holding a client.

Every transaction owns its [checked-out client](https://node-postgres.com/apis/pool), rolls back on error and discards session state before release. Broken clients are removed. Idle loss emits only a fixed diagnostic. Shutdown closes once and rejects new work. Surface only stable internal outcomes. Do not expose SQLSTATE, paths, PIDs, identifiers, prompts, raw driver exceptions or credentials to the browser. If isolation, clock, recovery or marker integrity is uncertain, stop grants and follow the [threat response](THREAT_MODEL.md). Treat live data and backups according to [classification](DATA_CLASSIFICATION.md).
