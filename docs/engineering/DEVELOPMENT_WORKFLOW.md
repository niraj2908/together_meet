# Development workflow

1. Confirm root, read [agent rules](../../AGENTS.md), inspect existing changes without modifying Git and select the authorized roadmap gate.
2. Map work to a feature ID, user journey and failure case. Record unresolved assumptions and write an ADR for significant trade-offs.
3. Define acceptance evidence before implementation. Reproduce defects with synthetic data and retain a failing regression case before repair.
4. Run focused checks then adjacent regressions within the [resource strategy](RESOURCE_STRATEGY.md). Record exact commands and unavailable checks. Review tracked diffs and untracked contents separately for secrets and accidental artifacts.
5. Update progress, milestone README and relevant decisions. Report severity, limitations, rollback and recommended Conventional Commit to the maintainer. Stop at the stage boundary.

A blocker prevents the stated gate. High denotes material privacy, safety, cost or reliability exposure. Medium requires mitigation before the affected pilot. Low covers minor documentation or process gaps.

## Stage 1 local development

Choose the exact [Node LTS](https://nodejs.org/dist/v26.15.1/) in `.nvmrc` and [pnpm](https://registry.npmjs.org/pnpm/11.29.1) from `packageManager` through an existing version manager or isolated tool directory. Verify archive integrity before use. Do not replace system tools. A version mismatch should be fixed in the shell before installing. For an isolated POSIX setup, unpack the matching native Node archive and [pnpm archive](https://registry.npmjs.org/pnpm/-/pnpm-11.29.1.tgz) in a private tools directory. Compare the Node SHA-256 with the release checksums and pnpm SHA-512 with the registry integrity field. Put Node’s bin directory and a bin directory with a `pnpm` link to the extracted `bin/pnpm.mjs` first on the current shell’s PATH. Verify both versions below. The app never looks in a checkout-specific runtime directory.

| From the root | Effect |
| --- | --- |
| `node -v` and `pnpm -v` | Expect v26.15.1 and 11.29.1 |
| `node tools/resources.ts install` | Preflight the project store, dependencies and cache before installation. See [operation budgets](RESOURCE_STRATEGY.md) |
| `pnpm install --frozen-lockfile` | Install reviewed versions, with dependency scripts disabled in workspace settings |
| `pnpm dev` | Watch the API and serve hot web updates with it at <http://127.0.0.1:5173/> |
| `pnpm typecheck` | Validate contracts, API, web, tools and tests |
| `pnpm lint` | Run Biome with warnings treated as failures |
| `pnpm format` and `pnpm format:check` | Write or verify supported TS, TSX, CSS and JSON files |
| `pnpm test` and `pnpm test:integration` | Run sequential Node tests and loopback process checks |
| `pnpm build` | Emit contracts, API and static web files under their respective dist directories |
| `pnpm check` | Run all read-only quality checks, tests and builds in sequence |
| `pnpm audit` | Query registry advisories separately. Report network failures as unknown |

No dotenv files are read. [The example](../../.env.example) documents the listener port. Use `API_PORT=5174 pnpm dev` in a POSIX shell if the default port is occupied. Valid ports are decimal 1024–65535. Stop with Ctrl+C. The watcher restarts the API for TypeScript changes in apps/api/src or packages/contracts/src. Vite rebuilds client code and styles. The browser replaces the entry module in the current document and can reset React state. Reload for HTML shell changes or if EventSource is unavailable. Restart for configuration changes or after a failed startup. Open `/diagnostics` for database-independent health checks. At most eight live update streams are accepted. Close unused tabs and reload if disconnected. `/`, `/signup` and `/security` use the [local account database](DATABASE_DEVELOPMENT.md). After a build, `node apps/api/dist/main.js` runs just the health API in this installed workspace. Stop the development process first or select a different port.

A local run needs loopback socket access. If denied, run in an authorized local terminal. Never widen the bind address. Keep credentials and participant data out of this prototype. See [Stage 1 decisions](../architecture/decisions/ADR-0004-frontend-and-backend.md) for deployment gaps.

For instant meetings use [database setup](DATABASE_DEVELOPMENT.md) through migration 0007, then `pnpm dev`. Open two separate browser profiles at the same loopback origin. Create a lobby, start, copy an invitation and use the other profile to sign in and request entry. Check pending status after reload. Withdraw, reuse the grouped code with a new request and end the room from the first profile. Never paste live links or codes into issues or screenshots.
