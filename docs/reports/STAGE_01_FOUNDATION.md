# Stage 1 · Engineering foundation

2026-12-18 · Local checks passed · Pending maintainer review

## Stage 1.1 independent review · 2026-12-18

The human committed Stage 1 as `4bdb462` during an interruption. On resumption, `main` had a clean worktree, the expected origin and 69 tracked files matching the pre-interruption review copy. Stage 1.1 is a follow-up to that commit. No Git writes, new dependencies, global changes, external application testing, spending or Stage 2 work.

### Confirmed and corrected

- The earlier PATH override selected an isolated toolchain because the shell provided Node 26.0.0 and pnpm 10.18.0. Verified the Node archive SHA-256 and pnpm SHA-512 against the previously obtained values and extracted independent tools. With Node 26.15.1 ARM64 and pnpm 11.29.1 on PATH, no application command depends on files in the original ignored cache. See [setup](../engineering/DEVELOPMENT_WORKFLOW.md).
- The original development command built once. Added entry-module replacement and CSS updates via Vite watch, a same-origin event stream and a limited TypeScript watcher. The review caught temporary-config restart loops, a premature Vite preload placeholder and dev output written to dist. Native config loading, post-generation publication and explicit watch write suppression fixed them. See [ADR 0004](../architecture/decisions/ADR-0004-frontend-and-backend.md).
- A loopback bind alone accepted arbitrary Host values. Bound requests now require the printed authority and matching Origin when present. Tests deny foreign origins and hostnames, validate headers and body rejection, and check seven unsupported methods. Kept the one-origin design, fixed errors, explicit timeouts and closed payloads. Removed an overly broad generic type predicate. Accept valid JSON media types with different casing or whitespace.
- The original integration test launched the server directly. It could miss watcher failures. It now exercises the supervised command, port conflicts, the live update stream, source denial, production HTML isolation and port reuse after SIGTERM. Browser unit tests check abort signals and the exact four-second deadline with controlled time. Import tests use Vite’s parser for imports and re-exports. Reviewed the static graph without finding cycles. Computed asset imports are limited to the development client.
- Code changes cover the root dev command, tools/dev.ts and tools/watch.ts, API app and startup, web TS configuration, entry, hot client and response handling, the contract matcher and focused tests. Documentation updates cover the README, progress, agent guide, repository map, ADR, inventory, workflow, testing and this report. Git ownership remains exclusively with the maintainer.

### Reproducibility and security evidence

The source-only copy excluded Git metadata, dependencies, credentials, builds and caches. With a fresh store, the initial sandboxed registry attempt failed before packages were installed. The authorized `pnpm install --frozen-lockfile --ignore-scripts` fetched 76 packages with zero reuse in 29.8 s. All 11 direct links including both internal links resolved inside that copy. A second clean copy containing the revised sources installed offline from that new store in 0.95 s. Both copies passed `pnpm check`. SHA-256 matched all nine outputs across both copies and the working checkout. These were local macOS runs on the same computer.

The dependency versions and lockfile are unchanged. `pnpm store status` reported untouched packages. Rechecked 130 SHA-512 integrity entries, the inventory counts and 76 installed manifests with no preinstall, install or postinstall scripts. TypeScript, Biome, Rolldown and Lightning CSS native files were ARM64. `pnpm audit --json` initially hit sandbox network restrictions. The completed registry check reported zero known advisories across 130 entries. It does not certify action bundles, runtime binaries, optional platforms or unpublished issues.

Parsed CI YAML locally. Checked main push and pull-request triggers, read-only contents, disabled credential persistence and caching, three full commit pins, version declarations, root working directory, frozen install, timeout, cancellation and no deployment. Ran the install and check commands locally with CI set. Hosted Actions, Linux and action internals remain unverified. No actionlint executable was installed.

### Browser and lifecycle evidence

Used installed Chrome 159.0.8154.108 headless with an isolated profile after the in-app connection failed. Checked 375×812, 390×844, 768×1024, 1366×768, 1440×900 and 320×800 CSS pixels with reduced motion. No horizontal overflow or active animations. Tab focused the 44 px button with a 3 px outline. Computed contrast from the CSS color pairs was at least 5.75 to 1 for text, 5.96 to 1 for focus and 5.45 to 1 for the status symbols.

Enter issued another readiness request. Holding a local request showed loading, then timeout. Releasing the hold and refreshing recovered. Ten rapid refreshes ended connected. Simulated missing and restricted browser APIs produced eight unavailable entries. No media prompt, third-party page request, CSP violation or unexpected exception in the final run. After shutdown the expected connection refusal produced Backend unavailable.

In the isolated copy, modified and restored a TSX heading, stylesheet color and API liveness response. Browser document time origin stayed unchanged for both frontend edits and reversions. Each API edit replaced the sole listener and served the expected new response. Compared restored sources byte for byte. Verified production hashes before and after watch, no update code in built web assets, and 404 for development paths on the compiled API. A second `pnpm dev` exited 1 with a port conflict. Real terminal Ctrl+C logged stopped and exited 0. No remaining sampled descendants or open test listener.

### Measured resources

| Local observation | Stage 1.1 result |
| --- | --- |
| Volume available | 20.48 GiB initially, 18.93 GiB before fresh install and 18.72 GiB afterward. Final sample 19.39 GiB, above the 15 GiB reserve |
| Workspace | About 1.49 GiB including ignored evidence. Root node_modules 166 MiB, store 166 MiB, .cache 1.16 GiB including about 731 MiB of review copies, isolated tools and browser evidence. Kept all generated files ignored |
| Timings | Separate warm pnpm runs took 0.87 s for test, 1.53 s for test:integration and 1.11 s for build. Full checks in the two copies took 9.55 s and 12.29 s. All 12 unit and boundary tests and both integration tests passed, zero skipped |
| Web assets | 227,326 bytes total, 71,348 bytes with per-file Node gzip. JS 223,525 bytes, 69,533 gzip |
| Development | Warm spawn to listener 598 ms and ready fetch 622 ms. Sampled 179,472 KiB RSS for the serving process and about 445 MiB summed across pnpm and descendants. Shared pages may be counted repeatedly |
| Compiled API | 97 ms to listener, 102 ms to readiness, 80,752 KiB sampled RSS |

Times and memory are single observations. Directory sizes include shared APFS blocks. Machine-wide free space varies independently of this work. No capacity, encryption or production security conclusions follow.

### Disposition

- **BLOCKER** and **HIGH** · None found for the authorized local gate. The original high risks below continue to preclude public service.
- **MEDIUM** · Hosted Linux CI, other engines, real mobile devices and assistive technology remain unverified. Resolve before relying on those platforms.
- **LOW** · Hot entry replacement can reset React state. Reload HTML shell edits and restart after tooling changes. No full component state preservation or comprehensive accessibility audit.

Reproduce using the [root commands](../../README.md). The next decision is manual review and commit of Stage 1.1. Suggested commit is `fix: enable local hot updates and verify workspace reproducibility`. Stage 2 requires separate authorization.

## Original Stage 1 executive summary and baseline

Together Meet now has a runnable local diagnostics page, health API, strict workspace and verification workflow. No authentication, meetings, media processing, AI, remote control, persistent data or hosting was implemented. All future requirements remain in the [feature matrix](../product/FEATURE_MATRIX.md). Additional spend was zero.

The physical directory and Git root matched the designated Desktop checkout. Read-only inspection found `main` at human commit `fb48b7f`, origin fetch and push URLs both `https://github.com/niraj2908/together_meet.git`, 32 tracked baseline files and no pending work. The Stage 0 audit described the earlier pre-commit state. The commit and explicit Stage 1 authorization resolved that difference. All Stage 0 documents and rules were reviewed. No Git writes, hooks, publication, global installs, Docker or paid services were used.

## Runtime, structure and changes

The original tools were Node 26.0.0 and pnpm 10.18.0. Selected Node 26.15.1 LTS over the shorter remaining 24 and 22 lines. Verified the native archive against [Node SHA-256](https://nodejs.org/dist/v26.15.1/SHASUMS256.txt) and pnpm 11.29.1 against registry SHA-512. Used ignored local tools. The original pnpm tries to provision the pinned version outside the project and was sandbox-blocked. The current workflow accepts any installation of the pinned versions on PATH. See [ADR 0003](../architecture/decisions/ADR-0003-workspace-and-runtime.md) and [ADR 0004](../architecture/decisions/ADR-0004-frontend-and-backend.md).

| Change | Files and responsibilities |
| --- | --- |
| New root tooling | .nvmrc, .env.example, package.json, pnpm-workspace.yaml, pnpm-lock.yaml, tsconfig.base.json, tsconfig.json, biome.json, tools/dev.ts and .github/workflows/check.yml |
| New workspaces | package.json and tsconfig.json in each of apps/api, apps/web and packages/contracts. API src contains app, config, start and main. Web has index.html, vite.config.ts and src containing main, capabilities, connection, mark and style. Contracts exports src/index.ts |
| New tests | tests/{api,boundaries,contracts,web}.test.ts and tests/integration/workspace.test.ts |
| New documentation | ADR 0003, ADR 0004, dependency inventory and this report |
| Updated guidance | AGENTS.md, README.md, PROGRESS.md, repository structure, technology evaluation, ADR register, development workflow, testing strategy, resource strategy and roadmap |

The existing .editorconfig and .gitignore already covered text conventions, private settings, build output, caches and the public example. Retained both and preserved Stage 0 evidence.

## Security and semantics

- One loopback process serves explicit in-memory assets plus Fastify routes. No filesystem route or cross-origin grant. No dotenv loading, public environment prefix, cookies in readiness requests, analytics or capability uploads. Development rebuilds at startup.
- GET `/health/live` returns 200 with status `live` when responsive. GET `/health/ready` returns 200 with `ready` after initialization. In-flight readiness during drain returns 503 with `unavailable`. After shutdown the socket closes. No external dependency checks exist.
- Only exact ready JSON is accepted as success. The client cancels superseded requests and times out after four seconds. Server connection and request timeouts are ten seconds, keep-alive five seconds. A 1 KiB parser ceiling supplements rejection of body-bearing requests. Health routes reject unsupported ordinary methods with 405 and Allow GET. Errors use stable codes and logs contain lifecycle information only.
- No-store, same-origin resource policy, restrictive CSP, nosniff, no-referrer, frame denial and permissions restrictions cover the application. Camera, microphone, display capture and geolocation are denied. No encryption claim.
- Review found Vite dev URLs with absolute paths and malformed URL errors that echoed input. Changed serving strategy and framework error handling, then checked source denial, fixed error bodies and browser requests. The supplied agent rules were preserved and extended in the existing root AGENTS.md.

## Local results

| Check | Actual evidence |
| --- | --- |
| Frozen install | Offline replay from a fresh source copy without node_modules or dist reused 76 packages from the repository store in 0.83 s. Same machine and parent checkout, no independent machine trial |
| Quality | Strict TypeScript across four configurations, Biome lint and format check passed. Node unit and boundary suite 12/12, process integration 2/2. No skipped tests |
| Integration | Real HTTP with the frontend readiness client, asset fetch, secret fixture exclusion, denied source paths, invalid configuration, port collision, SIGTERM and failed request after exit |
| Browser | Installed Chrome 159.0.8154.59 headless with isolated profile after the in-app connection failed. Inspected 1120 and 320 CSS pixel layouts. No horizontal overflow at 320. Tab focused Refresh, Enter issued a second ready request. After server stop another Enter showed Backend unavailable with the expected connection refusal. Only local assets and readiness appeared in page requests. No capture prompt |
| Build | Nine outputs matched SHA-256 across repeat builds and the offline replay. The compiled API independently served ready and exited cleanly |
| Dependencies | Registry audit initially blocked by sandbox networking, then completed with 0 known vulnerabilities across 130 entries. No direct or installed dependency lifecycle scripts found for preinstall, install or postinstall. See [inventory](../engineering/DEPENDENCY_INVENTORY.md) |
| CI | Ruby YAML parsing and local trigger, permission and SHA checks passed. Reviewed pinned tag IDs and action manifests. No hosted run, deployment or credentials |

## Resource measurements

Apple M1, macOS 26.6.1, ARM64, 8 GiB unified memory. Single local observations with sequential test files and warm filesystem caches unless specified.

| Observation | Result |
| --- | --- |
| Volume available, df -k | Initially 22,250,004 KiB (21.22 GiB). Before first dependency attempt 21,918,132 KiB. After install 21,671,444 KiB. Final sample 21,640,164 KiB (20.64 GiB), above 15 GiB reserve |
| Install | Initial resolution stopped after 10.95 s on unavailable TypeScript 7.1.1. Corrected to 7.0.2. Successful install 138.32 s including 68 downloads and 8 reused packages. No fully cold timing claim |
| Disk footprint | Root node_modules 166 MiB, local store 166 MiB, web cache about 2.7 MiB. Ignored .cache about 460 MiB including isolated tools, archives, browser evidence and replay. APFS clones and unrelated volume activity prevent attributing the df delta to packages alone |
| Wall time | pnpm check 5.47 s. Separate warm runs of pnpm build 1.13 s, pnpm test 0.76 s and pnpm test:integration 0.88 s |
| Static output | HTML, SVG, CSS and JS total 227,304 bytes, 71,341 bytes summed after individual Node gzipSync compression. JS alone 223,503 / 69,524 bytes. Vite uses a different gzip estimate. Development serves uncompressed assets |
| Startup | Process spawn to listening / first successful readiness fetch was 579 / 607 ms for pnpm dev and 87 / 92 ms for the built API |
| Memory | Development Node process sampled at 114,144 KiB RSS after browser exercise. System free indicator 38% before and during. Swap used about 2,471 MiB initially and 2,407 MiB during. These are system samples and one process snapshot, without peak or browser attribution |
| Cleanup | Ctrl+C emitted stopped and exited zero. Listener and parent PIDs absent afterward. SIGTERM integration exited zero and subsequent fetch failed. No test server left running |

No inference, network load, real meeting, cross-platform performance or production capacity conclusion follows from these measurements.

## Original Stage 1 risks and next decision

- **Stage 1 blockers** · None observed locally.
- **High before public use** · No transport deployment, origin and identity enforcement, media protection, abuse controls, capacity proof or hosted cost guarantees. Keep local only.
- **Medium** · Linux CI, other engines, mobile devices, screen readers and broader accessibility remain unverified. Literal import checks do not secure hostile code. Review dependency notices and product licensing before distribution.
- **Low** · The original restart limitation was addressed in Stage 1.1. The in-app browser bridge was unavailable. Headless Chrome covered the local interface. Registry and action checks cannot exclude upstream compromise.

Follow the [workflow](../engineering/DEVELOPMENT_WORKFLOW.md). With the selected binaries on PATH, reproduce from the root.

```sh
node -v
pnpm -v
pnpm install --frozen-lockfile
pnpm check
pnpm audit
pnpm dev
```

Stop with Ctrl+C. To withdraw the local prototype, stop the process and have the maintainer select the reviewed baseline in their own terminal. No stored application state requires migration.

Niraj Kumar Singh subsequently committed Stage 1 as `4bdb462`. Stage 2 identity, invitations and admission require separate authorization and denial tests. Suggested commit is `feat: establish typed workspace and local system diagnostics`.
