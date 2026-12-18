# ADR 0006 · Control-plane database access

**Proposed 2026-12-18 for Niraj Kumar Singh.** Trial node-postgres with parameterized SQL in a backend repository module. This revises the preliminary Drizzle preference in the [comparison](../TECHNOLOGY_EVALUATION.md). The first critical queries have fixed shapes, a specific lock order and explicit privilege checks. The cost is manual result decoding, transaction cleanup and migration discipline. Prefer Kysely if query composition or type drift becomes the larger risk.

## Evidence and alternatives

Documentation and npm manifests checked 2026-12-18. Counts are direct `dependencies` entries per named manifest. Peers, optional dependencies and descendants are excluded. Counts overlap. They are neither install totals nor measurements of speed, executable size or risk.

| Candidate and registry metadata | Transactions, SQL and typing | Build, migration and runtime costs to test |
| --- | --- | --- |
| [pg 8.23.1](https://registry.npmjs.org/pg/8.23.1) 6, [types 8.23.1](https://registry.npmjs.org/@types/pg/8.23.1) 3, MIT. Node ≥16 | [Bind values](https://node-postgres.com/features/queries), keep identifiers static. Full CTE, lock and RETURNING control. Row generics can lie. Use [one checked-out client](https://node-postgres.com/features/transactions) per transaction | Driver and [bounded pool](https://node-postgres.com/features/pooling), no code generator. Handwritten SQL and independent schema comparison. Manual rollback on failure and destroy uncertain connections |
| [Kysely 0.29.10](https://registry.npmjs.org/kysely/0.29.10) 0, MIT. Node ≥22 | [Typed builder](https://kysely.dev/) plus pg dialect and pool. Use transaction callback and [forUpdate](https://kysely-org.github.io/kysely-apidoc/interfaces/SelectQueryBuilder.html). Escape to bound SQL for unusual PostgreSQL features | Query construction and TS inference cost. Keep declared or generated DB interfaces in sync. [Explicit migrations](https://kysely.dev/docs/migrations), separate catalog drift test |
| [Drizzle ORM 0.45.4](https://registry.npmjs.org/drizzle-orm/0.45.4) 0 plus driver, Apache-2.0. [Kit 0.31.11](https://registry.npmjs.org/drizzle-kit/0.31.11) 4, MIT. Node ranges unspecified | TS schema inference, [transaction callbacks](https://orm.drizzle.team/docs/transactions), pg pool. Inspect emitted SQL and use [bound SQL fragments](https://orm.drizzle.team/docs/sql) for explicit locks and complex joins | Mapping layer and optional CLI. [Generate and review SQL](https://orm.drizzle.team/docs/drizzle-kit-generate) from snapshots. A snapshot diff alone cannot detect unauthorized live DDL. Include privileges and policies in drift checks |
| Prisma 7.10.1 · [client](https://registry.npmjs.org/@prisma/client/7.10.1) 1, [pg adapter](https://registry.npmjs.org/@prisma/adapter-pg/7.10.1) 4, [CLI](https://registry.npmjs.org/prisma/7.10.1) 6, Apache-2.0. Client and CLI allow Node ≥24 on this line | Generated model types, adapter pool and [interactive transaction](https://www.prisma.io/docs/orm/v7/prisma-client/queries/transactions). Inspect generated queries. Use [tagged raw SQL](https://www.prisma.io/docs/orm/v7/prisma-client/using-raw-sql/raw-queries) for the critical lock path | Client generation, mapping, CLI preinstall and [development shadow DB](https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/shadow-database) for drift. Review generated migrations including unsupported objects. Test with scripts disabled. Registry default CLI returned 8.0.0-rc.45, so compare a matched 7.x set |

MIT and Apache-2.0 allow commercial use with applicable notices and terms. Recheck all shipped artifacts. No runtime compatibility test on Node 26.15.1 yet. Better Auth documents [pg and Kysely](https://better-auth.com/docs/adapters/postgresql), [Drizzle](https://better-auth.com/docs/adapters/drizzle) and [Prisma](https://better-auth.com/docs/adapters/prisma). Keep its schema, migrations and least-privilege pool separate. Adapter support proves neither transaction sharing nor session revocation.

## Review contract for every candidate

| Operation | Required database behavior |
| --- | --- |
| Create meeting | One transaction for meeting, owner binding and scoped idempotency result. Start separately and count host once |
| Reserve seat 100 | [Lock protocol](../MEETING_LIFECYCLE.md). Show the exact SQL, transaction connection and post-lock snapshot. No network call while locked |
| Revoke session | Conditional version change and durable invalidation event. Repeated revocation must not reactivate a session |
| Expire room | Conditional transition against immutable deadline. Invalidate outstanding leases even if the sweeper runs late |
| Remove participant | Write denial, increment revision, revoke device grants and enqueue cutoffs together. Release only after downstream accounting is safe |
| Unique membership | Enforce the [room and subject keys](../IDENTITY_MODEL.md). Resolve a duplicate to the same authorized record without re-approving |
| Read interview panel | Use independent credentials. Join active assignment on organization, round, reviewer and artifact scope. Omit unauthorized rows and columns. Test actual room credentials against the same query |

Validate request schemas first and decode result shape, nullability, timestamps, integer ranges, affected-row counts and enums at the repository boundary. No builder validates caller authority. Never interpolate a user-supplied identifier, log bound parameters or let database exceptions enter public responses.

**Experiment and reversal.** Use reviewed numbered SQL, one migration lock and immutable checksums. Expand, backfill, verify and contract separately. Compare a clean rebuild with an upgraded fixture, including constraints, indexes, policies, grants and migration ledger. Fail on deliberate drift. Exercise an interrupted migration, previous binary compatibility, restore and deletion replay. Run the same denial and two-connection suite before switching libraries. Measure cold install, native files, build time, type-check cost, RSS, query count, plans, pool wait and latency distribution. Require [dependency admission](../DEPENDENCY_POLICY.md) including scripts, maintainers, full transitives and advisories before adding even the driver. No migration tool or package accepted here.
