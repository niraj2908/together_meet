# Repository map

Current root contains public orientation, agent rules, contribution and security guidance, progress and text/ignore policies. Under docs, product owns scope and gates, design owns interaction and accessibility, architecture owns decisions, security owns boundaries, engineering owns validation, infrastructure owns costs, roadmap owns sequencing and reports capture dated evidence.

In the Stage 0 proposal, apps/web would own PWA presentation, apps/api would own server modules and packages/contracts would contain versioned wire schemas without secrets or database clients. Introduce shared packages only after two real consumers exist. Keep provider types in adapters. Place focused tests beside code and cross-boundary journeys in a dedicated test suite once needed.

Keep raw recordings, candidate data, model weights, local dumps and credentials outside version control. No application directories were needed for Stage 0.

## Stage 1 layout

| Path | Responsibility |
| --- | --- |
| `apps/web/src` | Account screens at `/` and `/signup`, [security settings](../../apps/web/src/security.tsx) at `/security`, diagnostics at `/diagnostics`, capability checks and cancellation-aware readiness client. Browser types only |
| `apps/api/src` | Fastify factory, process configuration, lifecycle and API-only entry point. Node types only |
| `packages/contracts/src` | Closed health and authentication payloads and exact runtime matching. Both apps import the package root. No platform dependencies |
| `tools/watch.ts` and `tools/dev.ts` | Supervise the loopback process and serve watched Vite outputs. The dev-only client in `apps/web/src/hot.ts` consumes asset notifications |
| `tools/resources.ts` and `tools/resource-report.ts` | Destination-specific preflight and metadata-only footprint reporting. See [resource strategy](../engineering/RESOURCE_STRATEGY.md) |
| `apps/web/src/diagnostics.tsx`, `apps/web/src/security.tsx` and `apps/web/src/meetings.tsx` | On-demand views. The account shell checks session state before loading settings or meeting controls |
| `tests` and `tests/integration` | Unit, dependency boundary, network and process verification |
| `.github/workflows/check.yml` | Read-only CI on main pushes and pull requests targeting main |

Root configuration owns shared strictness and quality tools. Each application owns its runtime dependencies. The package export selects TypeScript for types and the source condition during development and tests. The compiled API uses the default JavaScript export. Build contracts first. Keep generated `dist`, stores and caches ignored.

## Stage 2.0

[Meeting policy](../../apps/api/src/domain/meeting-policy.ts) owns pure server-side checks. The database trial compares boundary outcomes with this policy alongside the [Node policy suite](../../tests/meeting-policy.test.ts). Keep persistence, provider SDKs and HTTP parsing outside the domain. These internal snapshots and outcome codes are private to the backend.

## Stage 2.1

- `apps/api/src/database` owns validated local configuration, connection lifetime, migration verification and the typed command adapter. Only this backend boundary imports pg. The diagnostics entry point opens no pool. The [account session service](../../apps/api/src/database/sessions.ts) provides the internal lifecycle and handle parser. [PostgreSQL session tests](../../tests/database/sessions.ts) use the same guarded trial as meeting admission.
- [Local authentication](../../apps/api/src/auth.ts) is enabled explicitly by the dev runner. [Password operations](../../apps/api/src/database/accounts.ts) reuse the session service under a separate issuer login.
- `apps/api/migrations` contains ordered [PostgreSQL schema and commands](DATABASE_SCHEMA.md). `tools/build-postgres.sh`, `tools/cluster.ts` and `tools/database.ts` handle the [local lifecycle](../engineering/DATABASE_DEVELOPMENT.md).
- `tests/database` owns guarded synthetic fixtures and real transactions, independently of the loopback suite. Never stage `.local-data` or `.cache`.
