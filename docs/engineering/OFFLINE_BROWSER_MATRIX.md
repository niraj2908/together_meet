# Offline browser checks · Stage 3A-R3

One synthetic [lab](../../tests/browser/lab-page.ts), separate from the product. Run on one device at a time. The [report](../reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) records measured costs. The following statuses apply to this checkout and the specific configurations tried.

| Target | Evidence | Coverage or next action |
| --- | --- | --- |
| Chrome desktop · M1 | Tested | Installed Chrome 159 headless, offline pipe. Opus and four video codecs through 1080p. Repeat manually for desktop accessibility. |
| Chrome Android | Simulated only | Desktop Chromium, touch, narrow reflow, reduced motion and 4× CPU slowdown. Budget Android with Chrome remains pending. |
| iPhone 13 · Safari and Chrome | Pending separately | Lightning data cable. Run the procedure below in each browser. |
| iPad 11th generation · Safari and Chrome | Pending separately | USB-C data cable. Also rotate and try split view. |
| macOS WebKit engine | Tested · one unsupported | Nonpersistent WKWebView. Opus, VP8, VP9 and H.264 round trips. AV1 encoder rejected `av01.0.08M.08` at 180p. |
| Safari macOS | Pending | Installed. Open the file manually, including VoiceOver and background checks. |
| Firefox, Edge and other browsers | Pending | Firefox and Edge absent here. Use the same portable file where available. Record missing APIs separately. |

## Repeat locally

With the pinned runtime and installed dependencies, run `pnpm resources:check browser`. Run `pnpm lab:chromium` then `pnpm lab:webkit` on this Mac. The latter compiles a temporary Apple command line tools host, opens a small foreground window and uses a [nonpersistent store](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/nonpersistent/). Keep it visible. Both commands remove their own temporary directories. No listener, remote debugging port or Safari automation permission is needed.

Chrome checks 320×650, 360×800, 390×844, 844×390, 768×1024, 820×1180, 1180×820, 1280×720 and 1440×900 in light and dark. The constrained run uses 320×650, a single 180p job and deterministic A–F traces. WebKit checks three sizes. [Playwright](https://playwright.dev/docs/browsers) could unify engine automation after dependency review. It needs compatible builds including patched Firefox and cannot substitute for mobile Safari. No runner or browser downloads for this stage.

## Owner run · no server

1. Run `pnpm lab:offline`. Open the printed `lab.html` directly in Chrome and Safari separately on the Mac. Transfer only the two generated files to **On My iPhone/iPad** via a trusted local file transfer. Close other tabs and use a private, offline browser window. Do not enter account details or grant media access.
2. Open the HTML in the target browser if offered. A Files preview showing “Lab inactive” does not count. If local navigation is unavailable, while disconnected from the internet try the whole `offline-url.txt` data URL directly in a private address bar. Never submit it to search. If blocked, record **launch blocked** and stop that run. A local URL may lack a [secure context for WebCodecs](https://www.w3.org/TR/webcodecs/). Use timing and traces if enabled. Record the context limitation separately from a rejected codec configuration. Never relax trust settings.
3. Optional inspection follows [WebKit guidance](https://webkit.org/web-inspector/enabling-web-inspector/). On the Mac enable Safari → Settings → Advanced → Show features for web developers. On the device use Settings → Apps → Safari → Advanced → Web Inspector (older systems omit Apps). For [Chrome 115+ on iOS 16.4+](https://developer.chrome.com/blog/debugging-chrome-on-ios), enable Chrome → Settings → Content Settings → Web Inspector and relaunch if available. Connect the listed cable, unlock and trust only your own Mac if comfortable. In Safari → Develop → device, choose only the lab tab if listed. Check Network for zero page subrequests. Observe Timelines if offered. Repeat timing unplugged without inspection. Disconnect and restore previous inspection settings.
4. With touch and then keyboard where available, check labels, visible focus, Stop, live status and report selection. Try VoiceOver or TalkBack, larger text, reduced motion, both themes and rotation. Require readable controls without horizontal scrolling. Run frame timing and A–F replay. Try Opus then each displayed video format at 180p, increasing one step at a time only after complete output and responsive controls. Record unavailable, stopped, missing output and failed separately. Display ticks measure page scheduling, never delivered video FPS.
5. Start timing, switch apps briefly and return. Repeat across a screen lock and a longer suspension. Expect stopped work or a fresh page after eviction, no automatic restart, and a successful explicit rerun. Record missing lifecycle signals and reloads. Compare three short runs and a minute idle for stutter, sustained memory growth where tools expose it, warmth and system warnings. Stop on pressure, repeated stalls, capture prompts or external requests. Never force memory exhaustion. Thermal observations are manual. Unavailable measurements stay unknown.
6. Choose a coarse observation. **Show report** selects the last 12 aggregate results in memory. Review before manually copying locally. Keep only browser/OS major, device class, orientation, inspection status and outcomes alongside the aggregate. No identifiers, media, full URLs, screenshots, raw timelines or automatic uploads. Clear results and close the tab. Save wanted aggregates before testing eviction.

## Evidence boundary

Each device can independently observe local responsiveness and codec results. USB inspection does not calibrate clocks or see final packet egress. Neither mobile device currently meets [ADR-0012](../architecture/decisions/ADR-0012-media-qualification.md) requirements for loss-accounted, separately timed observation of both directions, retries, drops and relay output. No network media clearance. Trace replay and CPU throttling cannot validate Android hardware, real transport, speech quality or battery life.
