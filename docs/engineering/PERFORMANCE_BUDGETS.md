# Performance budgets

## Browser delivery

Use decimal bytes for these starting targets. A regression needs attribution, a measured benefit and a plan to reduce the cost or revise the target with evidence.

| Cold sign-in on the default path | Target | Measurement |
| --- | ---: | --- |
| Initial JavaScript | 150,000 B | Sum gzip of entry and all required initial scripts |
| Initial page transfer | 500,000 B | Count HTML, JS, CSS, artwork, boot requests, duplicate transfers and headers. Separate static compression estimates from network observations |
| Persistent app-managed storage | 10,000,000 B | Default app data across browser stores, excluding browser-managed HTTP cache and required HttpOnly cookies. No authentication secrets in script storage |

Run `pnpm build` and measure raw and gzip bytes per emitted asset using the pinned Node runtime. Check which chunks load on a fresh visit. Compare the same route, browser, cache state, viewport and compression settings. Count open streams separately. Record first paint, request count, repeated navigation, settled heap samples and listener growth. Verify cold errors, offline recovery, keyboard use and both themes. Compare against the [1R baseline](../reports/STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md). A single sample cannot establish a speedup or rule out leaks.

[Stage 2.2C-2](../reports/STAGE_02_2C_2_DESIGN_SYSTEM.md) measured 73,759 B of initial JavaScript and 82,853 B for initial static assets with Node gzip. The 2,453 B increase over 1R pays for shared form feedback, icons, responsive styling and accessible states. Keep settings and diagnostics scripts deferred. Preserve the single watched stylesheet until a measured benefit justifies a change to development asset updates.

[Stage 2.3A](../reports/STAGE_02_3A_MEETING_FOUNDATION.md) measured 74,539 B initial JavaScript and 84,651 B initial static gzip with the same method. The 780 B script and 1,798 B total increases cover fragment handling, navigation, icons and shared CSS. The 4,383 B meeting script and 1,492 B tide illustration load on demand. A local Chrome cold sign-in observed 277,114 transferred bytes and nine requests including development traffic. Script-managed storage remained empty.

Keep basic workflows available without installing models, permitting optional storage or enabling acceleration. Expensive features require separate CPU, memory, transfer, cache, battery and degradation budgets before adoption. Keep accessibility and account protections intact. See [adaptive behavior](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md).

## Workstation and service

Use [operation budgets](RESOURCE_STRATEGY.md) for local disk, CPU and test concurrency. Production estimates must include simultaneous active clients, connection pools, isolation, egress, failure recovery, queue limits and cost per workload. Measure latency distributions with sufficient samples under sustained load. Establish alert thresholds and overload behavior before rollout. No production capacity is inferred from a developer machine or database seat counts.
