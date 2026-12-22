# Testing strategy

Official guides reviewed 2026-12-18. The Stage 0 comparison below preceded the selection of Node’s test runner.

| Layer | Candidate and reason | Representative evidence |
| --- | --- | --- |
| Pure policy | [Node test runner](https://nodejs.org/api/test.html) minimizes tooling. [Vitest](https://vitest.dev/guide/) merits its dependency if transform and UI fixture reuse saves work | Deterministic deadline, quota rounding and role transition tests |
| Database | [Testcontainers](https://node.testcontainers.org/) offers isolation at image and VM cost. Compare a single disposable local database | Migrations, concurrent admission, row policies and deletion after restore |
| Browser | [Playwright](https://playwright.dev/docs/intro) for Chromium, Firefox and WebKit plus real mobile Safari and Android checks | Permission refusal, device removal, screen share, keyboard flow and reconnect |
| Control load | [k6](https://grafana.com/docs/k6/latest/) for authorized synthetic signaling and API tests | p50/p95/p99 latency, failures and memory at each step |
| Media | [LiveKit load tools](https://docs.livekit.io/transport/self-hosting/benchmark/) or equivalent provider harness | Publish and subscribe separately, correlate receiver stats with provider meters |

Use synthetic fixtures for automated load tests. Obtain consent for real participant trials. Increase from 2 to 5, 10, 25, 50 and 100 endpoints on approved infrastructure. Vary TURN-only, blocked UDP, constrained bandwidth, jitter, packet loss, screen shares and simultaneous reconnects. Record versions, codec, region, device mix, traces, run count and failures. Repeat trials and report dispersion. A signaling test cannot establish media capacity. Require the separate [real participant gate](../product/ACCEPTANCE_CRITERIA.md).

For AI measure word and character error by language, attribution errors, language confusion, human translation adequacy and synthesis intelligibility, plus p95 caption delay and memory during a call. For gestures measure missed and false events across lighting and mobility conditions. Use consented evaluation material. Block release on data leakage or consent bypass.

## Stage 1 verification

Use the [root commands](DEVELOPMENT_WORKFLOW.md) with one Node test worker. Contract tests reject wrong fields, types and states. Fastify injection covers both health routes, an in-flight request during drain, security headers, body denial, unsupported methods and fixed errors. Browser-independent tests exercise guarded API detection, loading, abort, timeout, stale and invalid responses. The import check uses Vite’s parser to review imports and re-exports alongside manifests. Computed imports are confined to the hot-update client. This check cannot isolate hostile code.

Integration launches the watcher on a temporary loopback port and verifies asset updates, source denial, foreign Host and Origin rejection, real HTTP readiness, failed startup, SIGTERM with an open stream and immediate port reuse. This suite requires a free local socket. It does not render React.

For a real browser pass, open `/diagnostics` and inspect network and console output. Verify same-origin assets and a ready response, Tab to Refresh, press Enter and observe a second request. Check 320 CSS pixel reflow and the focus outline. In an isolated source copy, change and restore a heading and a CSS color. Verify both updates without navigation. Temporarily change the liveness response and check the new and restored responses with one listener. Confirm the production artifacts are unchanged. Stop the process and refresh within the still-open document to check failure. Do not grant media permissions. Record browser version, limitations and resource observations in the stage report. Additional engines and assistive technology remain separate gates.

For account checks use the [isolated cluster](DATABASE_DEVELOPMENT.md) and `TM_DB_TEST=isolated pnpm dev` with synthetic credentials in a separate browser profile. Check inline errors, registration, failed and successful login, reload, unverified status and logout across sizes and color schemes. Inspect cookie attributes without recording values. Keep screenshots of empty forms or synthetic results under ignored `.cache`. [HTTP and SQL tests](../../tests/database/auth.ts) run inside `pnpm test:db` with the same guard.

For account security, use two isolated browser contexts for one synthetic account and a third identity for API ownership denials. Check the next protected request after revocation, back navigation, every password transition and sign-out scope. [SQL tests](../../tests/database/security.ts) use independent transactions and blocking observations to order competing login and password changes. Verify cleanup rollback and skipped busy accounts inside the isolated trial only.

[Instant meeting tests](../../tests/database/instant.ts) run inside the guarded database trial. Test-only principals cover both mailbox states. Use independent transactions, observed lock waits, transaction-local clock changes rolled back with fixtures and explicit queue and seat counts. For the [two-profile browser workflow](DEVELOPMENT_WORKFLOW.md), mask link fields and codes before capture, verify no cross-origin traffic and remove only the owned profiles.

## Stage 2.1 persistence

Use the [database runbook](DATABASE_DEVELOPMENT.md) separately from `pnpm check`. Tests require a real marked test cluster and explicitly fail when unavailable. The [barrier](../../tests/database/fixtures.ts) holds a write, waits for a separate observer to see the waiting backend blocked by that exact holder, and releases or rolls back. Check distinct seats and leak counts after settlement. Race both orders, exercise a room-independent transaction, cross a deadline and interrupt delivery after commit.

Use [resource preflights](RESOURCE_STRATEGY.md) before large writes. `pnpm test` covers injected byte counts, exact thresholds, failed inspection, recovery, destination selection, migration growth and restricted trial selectors without filling a real volume. Loopback tests check deferred routes and stream limits. Run heavy suites one at a time. When the default test data must survive, select a fresh private trial in the runbook before starting any server.

For client changes record gzip sizes from `apps/web/dist` separately from actual loopback requests. Use [performance budgets](PERFORMANCE_BUDGETS.md) and isolated synthetic accounts. Compare cold entry, repeated navigation, stale responses, network recovery, constrained CPU and storage denial. Include keyboard, reduced motion and narrow displays in both themes. Record listener counts and memory observations with their sampling limits. Close owned listeners, profiles and trials after recording results.

The [trial](../../tests/database/trial.test.ts) also compares catalog fingerprints across upgrades, rebuild and restore, tests runtime denials, lost connections, retry limits, command expiry during commit, cleanup rollback and deletion replay. Synthetic SQLSTATE injection tests retry handling separately from actual contention. The public-repository CI job uses the same source build and private sockets to allow controlled restart and restoration without publishing a database service. Local workflow parsing cannot establish hosted success.

[Control tests](../../tests/database/control.ts) add room and device isolation, clock-controlled expiry with rollback, contention, role changes, outage recovery and scoped delivery. [Transport tests](../../tests/control.test.ts) bound and drain waits. For browser verification use isolated sessions, capture no usable links, and check convergence without refresh after interruption and removal.

[Device tests](../../tests/devices.test.ts) exercise permission races, constraints, input ownership and audio routing. For [browser checks](../reports/STAGE_02_3C_DEVICE_PREVIEW.md), verify the isolated Chrome process has `--use-fake-device-for-media-stream=device-count=2` and `--mute-audio` before granting origin permissions. Abort on missing synthetic devices. Test denial separately. Count open tracks and contexts through dismissal, navigation and admission during an unanswered prompt. Inspect requests and storage without logging labels or identifiers. Retain only synthetic, masked evidence.
