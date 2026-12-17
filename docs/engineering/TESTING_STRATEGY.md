# Testing strategy

Official guides reviewed 2026-12-18. No test runner selected or installed by this stage.

| Layer | Candidate and reason | Representative evidence |
| --- | --- | --- |
| Pure policy | [Node test runner](https://nodejs.org/api/test.html) minimizes tooling. [Vitest](https://vitest.dev/guide/) merits its dependency if transform and UI fixture reuse saves work | Deterministic deadline, quota rounding and role transition tests |
| Database | [Testcontainers](https://node.testcontainers.org/) offers isolation at image and VM cost. Compare a single disposable local database | Migrations, concurrent admission, row policies and deletion after restore |
| Browser | [Playwright](https://playwright.dev/docs/intro) for Chromium, Firefox and WebKit plus real mobile Safari and Android checks | Permission refusal, device removal, screen share, keyboard flow and reconnect |
| Control load | [k6](https://grafana.com/docs/k6/latest/) for authorized synthetic signaling and API tests | p50/p95/p99 latency, failures and memory at each step |
| Media | [LiveKit load tools](https://docs.livekit.io/transport/self-hosting/benchmark/) or equivalent provider harness | Publish and subscribe separately, correlate receiver stats with provider meters |

Use synthetic fixtures for automated load tests. Obtain consent for real participant trials. Increase from 2 to 5, 10, 25, 50 and 100 endpoints on approved infrastructure. Vary TURN-only, blocked UDP, constrained bandwidth, jitter, packet loss, screen shares and simultaneous reconnects. Record versions, codec, region, device mix, traces, run count and failures. Repeat trials and report dispersion. A signaling test cannot establish media capacity. Require the separate [real participant gate](../product/ACCEPTANCE_CRITERIA.md).

For AI measure word and character error by language, attribution errors, language confusion, human translation adequacy and synthesis intelligibility, plus p95 caption delay and memory during a call. For gestures measure missed and false events across lighting and mobility conditions. Use consented evaluation material. Block release on data leakage or consent bypass.
