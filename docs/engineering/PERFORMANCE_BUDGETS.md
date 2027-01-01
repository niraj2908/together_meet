# Performance budgets

## Browser delivery

[Stage 3A](../reports/STAGE_03_A_MEDIA_PREFLIGHT.md) kept the Stage 2.5F sign-in script total at 76,209 B gzip and initial static sum at 88,964 B. Test-only code contributes zero browser bytes. The eight-caller simultaneous control burst exceeded the 100 ms optional queue deadline. A paced trial passed. Keep simultaneous load, renewal slack and all media budgets open.

[3A-R1](../reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md) preserved the 100 ms optional queue limit, 32 outstanding operations and four-client pool. Compare arrival through database guard as well as dispatch. A short successful burst cannot qualify tail latency or erase a failure.

Use decimal bytes for these starting targets. A regression needs attribution, a measured benefit and a plan to reduce the cost or revise the target with evidence.

| Cold sign-in on the default path | Target | Measurement |
| --- | ---: | --- |
| Initial JavaScript | 150,000 B | Sum gzip of entry and all required initial scripts |
| Initial page transfer | 500,000 B | Count HTML, JS, CSS, artwork, boot requests, duplicate transfers and headers. Separate static compression estimates from network observations |
| Persistent app-managed storage | 10,000,000 B | Default app data across browser stores, excluding browser-managed HTTP cache and required HttpOnly cookies. No authentication secrets in script storage |

Run `pnpm build` and measure raw and gzip bytes per emitted asset using the pinned Node runtime. Check which chunks load on a fresh visit. Compare the same route, browser, cache state, viewport and compression settings. Count open streams separately. Record first paint, request count, repeated navigation, settled heap samples and listener growth. Verify cold errors, offline recovery, keyboard use and both themes. Compare against the [1R baseline](../reports/STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md). A single sample cannot establish a speedup or rule out leaks.

[Stage 2.2C-2](../reports/STAGE_02_2C_2_DESIGN_SYSTEM.md) measured 73,759 B of initial JavaScript and 82,853 B for initial static assets with Node gzip. The 2,453 B increase over 1R pays for shared form feedback, icons, responsive styling and accessible states. Keep settings and diagnostics scripts deferred. Preserve the single watched stylesheet until a measured benefit justifies a change to development asset updates.

[Stage 2.3A](../reports/STAGE_02_3A_MEETING_FOUNDATION.md) measured 74,539 B initial JavaScript and 84,651 B initial static gzip with the same method. The 780 B script and 1,798 B total increases cover fragment handling, navigation, icons and shared CSS. The 4,383 B meeting script and 1,492 B tide illustration load on demand. A local Chrome cold sign-in observed 277,114 transferred bytes and nine requests including development traffic. Script-managed storage remained empty.

[Stage 2.3B](../reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) measures 74,652 B entry JavaScript (+113 B) and 85,664 B initial static gzip (+1,013 B). Most growth is shared responsive CSS. The lazy meetings chunk contains the control client and participant interface at 8,817 B gzip. Cold local Chrome observed 282,081 B over nine requests including headers and bootstrap. Application storage remained empty. Keep one outstanding [watch](../architecture/decisions/ADR-0008-meeting-updates.md) per mounted view and measure fan-out and contention before increasing limits.

[Stage 2.3C](../reports/STAGE_02_3C_DEVICE_PREVIEW.md) measures 74,659 B entry JavaScript (+7 B) and 86,769 B initial static gzip (+1,105 B) including shared preview styles. Meetings costs 9,171 B gzip. The separate 5,475 B device module loads on explicit request. Sample the input meter at 10 Hz without updating React on each tick. Release capture when hidden and keep the preview outside the admission path.

The final preview redesign at `a81c32c` supersedes those pre-redesign delivery figures. Using the same Node gzip method the entry is 74,661 B and the initial static total 87,024 B. Meetings is 9,366 B and device preview 5,717 B, both deferred. Keep media negotiation, codec helpers, effects and model payloads off initial routes. Count the first authorized media load separately in startup and CPU measurements.

[Stage 2.5A](../reports/STAGE_02_5A_EMAIL_VERIFICATION.md) measures 74,845 B entry JavaScript (+184 B) and 87,270 B initial static gzip (+246 B). Shared response handling and compact dialog styling load initially. The verification flow stays in the 4,906 B lazy security chunk. No delivery polling, new runtime dependency or extra pool.

[Stage 2.5B](../reports/STAGE_02_5B_ACCOUNT_RECOVERY_AND_LIFECYCLE.md) adds a lazy 2,004 B gzip recovery panel. Entry JavaScript is 74,969 B (+124), initial static gzip is 87,436 B (+166), and account security is 5,208 B (+302). The cold local visit used nine requests and 289,766 B including headers. Keep recovery code out of the initial path and hashing within the existing concurrency limit.

[Stage 2.5C-1](../reports/STAGE_02_5C_1_EXTERNAL_AUTHENTICATION.md) measures 75,262 B entry JavaScript (+293 B) and 87,803 B initial static gzip (+367 B). The disclosure control loads the 2,151 B provider module on demand. No provider SDK, discovery, third-party page load or additional status request on the ordinary collapsed sign-in screen.

[Stage 2.5C-2](../reports/STAGE_02_5C_2_PASSKEYS.md) adds a disclosure and lazy-load boundary. Entry JavaScript is 75,767 B gzip (+505 B), and the same initial static set is 88,310 B (+507 B). The 2,894 B gzip passkey chunk uses native browser APIs and loads only on opening the trial control. Keep capability and credential operations out of the entry script. Static sizes exclude headers and API responses.

[Stage 2.5D-1](../reports/STAGE_02_5D_1_HOST_TRANSFER.md) measures 75,765 B entry JS (−2 B), 88,319 B initial static (+9 B) and 10,206 B deferred meetings (+807 B), all gzip. The existing meeting chunk carries the new controls, validation and recovery. No new dependency or persistent browser storage.

[Stage 2.5D-2B](../reports/STAGE_02_5D_2B_BREAKOUT_ROOMS.md) measures 75,766 B entry JS (+1), 88,487 B initial static (+168) and 12,068 B deferred meetings (+1,862), gzip. The shared styles and lazy group UI reuse the existing watch. Keep one application query per edit and verify bursts before multi-process deployment.

[Stage 2.5D-3](../reports/STAGE_02_5D_3_SESSION_CONTINUITY.md) measures 75,859 B entry JS (+93), 88,580 B initial static (+93) and 13,038 B deferred meetings (+970), gzip. The cookie serialization and lazy confirmation UI use existing watch updates. Budget two issuer queries for idle renewal or three with password proof, plus a fresh room read. No per-device timer or new polling loop.

[Stage 2.5E](../reports/STAGE_02_5E_SCHEDULING.md) measures 76,206 B initial JS (+347 including 232 B of shared runtime), 88,960 B initial static (+380) and 13,928 B lazy meetings (+890). The extra import and owner controls keep the 5,726 B planner JS, 476 B planner CSS and 6,282 B QR encoder off the initial path. Load QR only on request. Watch the extra shared-runtime fetch under constrained links. These gzip sums exclude headers and API traffic.

## Media qualification

[Stage 3A-R3](../reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) measures codec callbacks, process samples and pure decisions separately. Keep the lab and offline controller outside the application entry. Capability detection and short synthetic runs cannot qualify a device tier. The [portable checks](OFFLINE_BROWSER_MATRIX.md) keep one job active, abort on background or reported pressure, expire at 20 s while timers run, and keep at most 12 summary rows. Never resume a stopped task automatically.

[Stage 3A-R5](../reports/STAGE_03_A_R5_ADAPTIVE_CODECS.md) adds **offline trial filters**. Keep the five-codec suite batched. Single runs offer two seconds batched or paced, plus an eight-second paced window up to 720p (400 audio blocks or 192 video frames). One job, four queued encodes, eight queued decodes, 1.5 s drain-wait bound and the existing page watchdog. Keep timing arrays local to one job.

For recommendations require clean drain and closure, complete coverage, sampled peak below eight, first output within 1 s, no missed input periods, ≥10 warm matches, ≤5% late and a warm empirical p95 within one video interval or two 20 ms Opus blocks. The second block allows for codec priming. Check the last two seconds separately for eight-second runs. These conservative screening thresholds require physical calibration. Exclude setup from warm callback comparisons and never infer sustained capacity from these small samples.

[Stage 2.4 validation](MEDIA_VALIDATION.md) defines proposed SLIs, thresholds, cohort sizes and failure experiments. Compare [estimated wire and compute demand](../infrastructure/MEDIA_CAPACITY.md) with observed usage before reserving resources. No meeting media measurements exist yet.

Keep basic workflows available without installing models, permitting optional storage or enabling acceleration. Expensive features require separate CPU, memory, transfer, cache, battery and degradation budgets before adoption. Keep accessibility and account protections intact. See [adaptive behavior](../architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md).

## Workstation and service

Use [operation budgets](RESOURCE_STRATEGY.md) for local disk, CPU and test concurrency. Production estimates must include simultaneous active clients, connection pools, isolation, egress, failure recovery, queue limits and cost per workload. Measure latency distributions with sufficient samples under sustained load. Establish alert thresholds and overload behavior before rollout. No production capacity is inferred from a developer machine or database seat counts.
