# Adaptive client architecture

The current client defers diagnostics, account security, meetings and device preview JavaScript, checks session state server-side and needs no application-managed persistent cache. The following requirements guide future milestones. They grant no feature permissions.

## Browser decisions

- Start with accessible HTML controls and the smallest necessary client code. Detect each capability when needed. Support keyboard navigation, high contrast, reduced motion and recovery from optional API failures. Preserve account access without camera, GPU or persistent storage.
- Use observed decode lateness, audio gaps, network feedback, task duration and visibility to reduce work in bounded steps. Recover gradually after stable samples. Avoid device scores and fingerprinting. Suspend offscreen animation and optional analysis in hidden tabs. Release listeners, workers, decoded frames and unused buffers. On memory pressure drop optional caches and effects first. Prefer acceleration when available and demonstrated reliable. Test software fallback.
- Under congestion preserve intelligible audio first. Adapt bitrate, resolution and frame rate up to 1080p when justified. Evaluate simulcast against scalable video coding for encoder load, interoperability, encryption and infrastructure cost. Subscribe selectively and cap simultaneous decoders and rendered tiles by visibility and measured capacity. Prioritize pinned views, active speakers and the visible page. Preserve roster and accessible speaker cues when reducing video. A target of 100 people including the host does not require 100 simultaneous decoders.
- Request explicit consent before costly optional processing. Offer background effects only on demand. Reduce gesture sampling frequency under load and pause when inactive. Avoid persistent frame storage. Use battery-conscious scheduling without requiring battery identifiers. Maintain an accessible manual alternative.
- Load selected language packs on demand, starting with English, Hindi and mixed Hinglish evaluation. Support future languages independently of UI startup. Show size and cost before download. Inspect quota where available, cap optional caches by bytes and versions, evict only owned replaceable entries and support user removal. Handle rejected writes, storage eviction and unavailable quota with memory-only use where safe or a clear unavailable state. Never silently upload content or fall back to external inference.

## Evidence and boundaries

Measure locally with synthetic data and coarse aggregate counters. Avoid account identifiers, raw device metadata and meeting content in performance records. No default telemetry. Verify [browser budgets](../engineering/PERFORMANCE_BUDGETS.md) on physical low-memory phones and desktops, including thermal pressure, long calls, battery use, accessibility and codec fallback. Simulation can expose regressions but cannot establish universal compatibility.

The [workstation policy](../engineering/RESOURCE_STRATEGY.md) governs developer tools only. Production requires independent capacity, E2EE compatibility, selective forwarding, congestion, failure, recovery and egress trials before any 100-person or quality claim. Service admission and revocation remain authoritative at every resource level. Preserve product scope and security when reducing optional client work.
