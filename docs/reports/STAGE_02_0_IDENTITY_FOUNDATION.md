# Stage 2.0 · Identity foundation

2026-12-18 · Local policy checks passed · Architecture pending human review

## Outcome and baseline

The only executable addition is a dependency-free backend policy module and its tests. Diagnostics and the health API remain the entire runnable product. The [feature matrix](../product/FEATURE_MATRIX.md) remains intact, including protected media, multilingual processing, the full browser IDE and attended Together Assist.

The physical directory and Git root matched the designated checkout. Read-only inspection found clean `main` at `82ba097`, 71 tracked files, local tracking reference `origin/main` and the expected fetch and push URLs for `niraj2908/together_meet`. The previous progress entry predated this human commit. The current request authorizes only Stage 2.0. Hosted CI and remote publication were not independently checked.

Reviewed instructions, requirements, prior reports, architecture, security, source, tests and CI before editing. No Git writes, credentials, provisioning, new dependencies, migrations, global settings, publishing or expenditure. No browser, network API or Fastify hook changes.

## Recommendations and limits

| Review | Decision for the next experiment |
| --- | --- |
| [Engine](../architecture/decisions/ADR-0005-database-engine.md) | Prefer PostgreSQL for per-meeting locking, constraints and independent privileges. Evaluate one isolated local ARM64 instance first. No hosting selection |
| [Access](../architecture/decisions/ADR-0006-database-access.md) | Parameterized node-postgres on one transaction client. Require result validation and schema drift checks. Kysely is the fallback for query composition |
| [Accounts](../architecture/decisions/ADR-0007-authentication-strategy.md) | Evaluate Better Auth separately. Prove protected token storage, explicit linking, rotation, recovery and immediate revocation before adoption |
| [Identity](../architecture/IDENTITY_MODEL.md) and [permissions](../security/AUTHORIZATION_MATRIX.md) | Separate principal, session, participant, membership and connection. Combine role eligibility with resource grants. No inherited interview, runtime or device privileges |
| [Lifecycle](../architecture/MEETING_LIFECYCLE.md) | Owner start fixes the 40-minute deadline. Waiting takes zero seats. Host and live reservations count toward 100. Proposed 30-second holds and 60-second reconnect grace. Lock is independent. Serialize on the root meeting, then take fresh reads, deduplicate and reserve |
| [Sessions and invitations](../security/SESSION_SECURITY.md) | Opaque server sessions and scoped media leases. Public 192-bit invitation locators lead to waiting. Keep global body denial on diagnostics. Only explicit future route policies can admit validated bodies |
| [Privacy](../security/DATA_CLASSIFICATION.md) | No central raw media or private transcript archive. Separate consent per purpose. Review short-lived operational records, 24-hour purge target, seven-day encrypted backup ceiling and deletion replay before persistence |

These are proposed designs. Expiry windows other than the committed duration, abuse thresholds and lease timing need validation. No database safety, authentication, provider, encryption or real-person capacity claim follows from the unit tests.

## Implementation and validation

[Policy](../../apps/api/src/domain/meeting-policy.ts) exposes `meetingDuration`, `capacityEligibility`, `meetingTransition`, `corePermission`, `waitingRoomAdmission` and `reconnectEligibility`. All consume supplied values. Internal results apply to a single check on current server snapshots. Never deserialize a user's asserted roles into these inputs.

The [11 new tests](../../tests/meeting-policy.test.ts) cover numeric and timestamp failures, the exact deadline, meeting edges, locked admission and reconnect, invitation expiry and revocation, conflicting ownership, removal, cross-room substitution, malformed inputs, unknown permissions and separation of recruitment and device control. The second pass reproduced an erroneous co-host approval with only one seat occupied. Added host presence and owner binding checks, rejected inconsistent counts and retested transfer and reconnect paths.

| Command or inspection | Observed locally |
| --- | --- |
| `node -v`, `pnpm -v`, `pnpm install --frozen-lockfile` | ARM64 Node 26.15.1 and pnpm 11.29.1. Four workspace projects already current. Scripts disabled |
| Baseline `pnpm check` | 12 unit and boundary tests, 2 integration tests and build passed with watcher and loopback access |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | Passed. Biome checked 30 files. Reviewed formatting of the two new TypeScript files |
| `pnpm test`, `pnpm test:integration` | 23/23 unit and boundary, 2/2 real loopback, zero skipped. Sandbox blocked file watching and loopback at baseline and on the standalone run. Authorized retries passed including shutdown and port reuse |
| `pnpm build`, final `pnpm check` | Passed. Same web asset names as baseline. New backend output 6,624 bytes, ignored |
| `pnpm audit --json` | Zero known matches across 130 existing entries. Excludes candidates, runtime and CI internals |
| Independent local checks | Parsed 19 TS/TSX files with Vite. No static cycles or boundary violations. Only tests import the policy. Compared source and compiled results against an independent allowlist across 2,880 role, state, room and action combinations |
| File review | Checked tracked diffs and untracked sources. All 156 local Markdown references resolved across 42 documents. Checked external references against public sources and registry manifests. Verified Markdown tables and fences and all 49 meeting state pairs against the diagram source. No visual Mermaid render. No changed-file secret or personal-path pattern matches. Git configuration and lockfile hashes matched baseline. The 18 paths below matched the unstaged changes exactly |

Apple M1 with 8 GiB unified memory. Initial system free indicator 39% with about 2,458 MiB swap used. Free disk sampled at 19.42 GiB before checks and 19.23 GiB after builds, above the 15 GiB reserve. Root node_modules and pnpm store each reported 166 MiB. Shared blocks and other activity prevent attribution of the volume delta. Sequential checks, no VM, database or model workload. No peak memory measurement.

## Risks and human decisions

- **High before integration or release.** Database races, stale grants, cross-tenant reads, provider cutoff, account recovery, consent withdrawal, restore safety, E2EE and actual 100-person performance remain unproven. Anonymous re-entry under a fresh principal remains possible. No guaranteed zero-cost hosting or email delivery.
- **Medium.** Candidate support, transitive dependencies and licensing, machine headroom, pooled context, external processor policies and hosted Linux CI require verification. No UI changes or new browser pass.
- **Low.** Third-party limits and documentation can change. Refresh the recorded versions and pricing at selection.
- **Local blockers.** None outstanding. Niraj Kumar Singh decides whether to accept the proposals, tune retention, host-loss and timing defaults, and separately authorize the [Stage 2.1 database trial](../roadmap/IMPLEMENTATION_ROADMAP.md). Require real independent-connection races, migrations, least-privilege access, restart, deletion and restore evidence before adding authentication routes. No Stage 2.1 work performed.

## Exact manual staging inventory

Only the following ten new and eight updated files are intended. Exclude builds, local tools, stores, configuration overrides and caches. Withdrawal requires only the maintainer selecting the prior reviewed sources. There is no stored state to migrate.

```text
apps/api/src/domain/meeting-policy.ts
tests/meeting-policy.test.ts
docs/architecture/decisions/ADR-0005-database-engine.md
docs/architecture/decisions/ADR-0006-database-access.md
docs/architecture/decisions/ADR-0007-authentication-strategy.md
docs/architecture/IDENTITY_MODEL.md
docs/architecture/MEETING_LIFECYCLE.md
docs/security/AUTHORIZATION_MATRIX.md
docs/security/SESSION_SECURITY.md
docs/reports/STAGE_02_0_IDENTITY_FOUNDATION.md
README.md
PROGRESS.md
docs/architecture/REPOSITORY_STRUCTURE.md
docs/architecture/TECHNOLOGY_EVALUATION.md
docs/architecture/decisions/README.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/DATA_CLASSIFICATION.md
docs/security/THREAT_MODEL.md
```

Suggested human commit is `feat(api): define meeting policies and document identity architecture`.
