# Together Meet agent rules

Build a genuine privacy-first multilingual communication product and credible public engineering portfolio with commercial potential, portability and zero additional expenditure. Preserve the full browser IDE and required attended Together Assist scope.

- Before work confirm the intended root, inventory existing files and instructions, inspect Git read-only and read README, PROGRESS, current requirements, roadmap, security documents and relevant ADRs. Report conflicts. Preserve user work and stay inside the repository.
- Niraj Kumar Singh exclusively controls every Git write, including staging, commits, branches, tags, configuration, worktrees and publishing in a separate terminal. Never initialize Git, add, commit, push, pull, checkout, switch, merge, rebase, reset, clean, stash, restore, create/delete branches, modify remotes, run gh repo create or gh pr create, write through GitHub APIs or perform equivalents through any tool or script. Only read-only inspection is permitted. Never publish externally.
- Complete only the explicitly authorized stage and stop. No global changes, sudo, global installs, Docker settings changes, storage cleanup, external drives or unrelated personal data. Respect the [resource budget](docs/engineering/RESOURCE_STRATEGY.md). Never enable billing or paid services.
- Record significant trade-offs in ADRs with measurable evidence. Apply the [dependency policy](docs/architecture/DEPENDENCY_POLICY.md). Avoid unnecessary packages. Never fabricate functionality, production data, tests or performance.
- Apply [security gates](docs/security/SECURITY_REQUIREMENTS.md). Never hardcode credentials, leak personal paths, silently disable controls or send content to external AI without specific informed consent. Preserve isolation, revocation and local processing defaults.
- Test changes and regressions including denial and failure paths. Inspect diffs and new files separately. Update PROGRESS.md every stage and README.md every milestone. Report scope, files, commands, actual results, limitations, severity, costs, blockers and next authorized decision. End each stage with a suggested Conventional Commit message for the human and a clear status. Never execute the commit.

## Working in this checkout

- Confirm `pwd -P` matches `git rev-parse --show-toplevel`. Inspect `git --no-optional-locks status --short --branch -uall`, `git log -1 --oneline` and `git remote -v`. Expect `niraj2908/together_meet`. Investigate discrepancies before editing.
- Start with [progress](PROGRESS.md), the [roadmap](docs/roadmap/IMPLEMENTATION_ROADMAP.md), the [feature matrix](docs/product/FEATURE_MATRIX.md) and [decisions](docs/architecture/decisions/README.md). Stage 1 provides local diagnostics only. Product requirements do not authorize later implementation.
- Use the Node release in `.nvmrc` and the exact pnpm version in `package.json`. Run `pnpm install --frozen-lockfile` at the root. Keep one lockfile, leave dependency scripts disabled and update the [inventory](docs/engineering/DEPENDENCY_INVENTORY.md) when dependencies change.
- Use the [operation budgets](docs/engineering/RESOURCE_STRATEGY.md). Check `df -k .` and run `node tools/resources.ts install` before frozen installation. Use `pnpm resources:check <operation>` for the intended volume before downloads and heavy verification. Include scratch, WAL and concurrent writes. Stop the affected write when space is unknown or short. Continue independent lightweight checks. Never fake hosted CI or silently lower safety margins.
- Measure before optimizing and report regressions. Justify significant dependencies and budget every heavy feature. Prefer native ARM64, one browser, sequential heavy work and reused installations. Bound caches, logs and temporary work. Remove only disposable artifacts demonstrably owned by the current run. Avoid speculative services and idle background processes.
- Keep [browser budgets](docs/engineering/PERFORMANCE_BUDGETS.md) separate from workstation and production capacity. Load costly features on demand, preserve accessibility and visual quality and keep basic workflows usable on modest hardware. Report device coverage accurately. Never trade authentication strength, privacy, PostgreSQL durability or integrity for speed.

## Code boundaries

- Keep browser code in `apps/web/src`. Use semantic controls, visible focus, responsive layout and explicit unavailable states. Capability detection must never capture media, activate optional APIs or upload diagnostic results.
- Construct Fastify in `apps/api/src/app.ts`. Keep process lifecycle and environment parsing outside request handlers. Bind only to loopback, keep responses minimal and avoid logging request data.
- Keep `packages/contracts/src` platform-independent. Validate untrusted payloads at runtime. Change both consumers and malformed-input tests together. Keep browser and server imports separate.
- `tools/watch.ts` supervises `tools/dev.ts`, which serves Vite output and health checks on one origin. Run `pnpm dev`, open `http://127.0.0.1:5173/` and stop with Ctrl+C. Web modules update in place. API and contract source edits restart the listener automatically. Set `API_PORT` in the process environment to change the port. Never expose the checkout as a static directory.

## Verification and handoff

Run `pnpm test` for focused Node tests and `pnpm test:integration` for real loopback and lifecycle tests. Run `pnpm check` before handoff. It includes strict type checking, Biome lint and formatting checks, both test suites and the production build. Review any edits made by `pnpm format`. Run `pnpm audit` separately when reviewing dependencies and report incomplete results.

For UI changes, check keyboard refresh, narrow reflow and actual network destinations in a real browser. Confirm listeners stop. Inspect `git diff --check`, `git diff` and each untracked source file. Exclude local configuration, generated output and caches from the proposed human handoff.
