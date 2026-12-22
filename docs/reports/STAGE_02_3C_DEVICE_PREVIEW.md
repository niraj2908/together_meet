# Stage 2.3C · Local device preview

Baseline `8d2f0bd`. The optional dialog is available before host start and guest or account entry, including while waiting. Opening the dialog does not start either input. Each switch requires an explicit action. The existing admission controller continues running independently. No API, schema, session, deadline, dependency or lockfile changes.

## Local lifecycle

- [Device ownership](../../apps/web/src/local-devices.ts) separates camera and microphone requests. At most one acquisition per kind can be pending across dialog remounts. Switching releases the previous input first. Disable, timeout, loss and teardown invalidate outstanding work. A late stream is stopped without attaching it. The 30-second app timeout cannot dismiss a native [permission prompt](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). Resolve it before retrying that input.
- Auto targets 360p below 768 CSS pixels at opening and 720p otherwise. Users can request 360p, 720p or 1080p. A constraint failure allows one relaxed retry retaining the selected device. Reject reported dimensions above 1920 × 1080. The muted inline preview shows delivered settings where available. Front-facing cameras mirror when reported, with a manual toggle.
- [Audio graphs](../../apps/web/src/preview-audio.ts) request supported echo cancellation, noise suppression and automatic gain control. The mic feeds only an [analyser](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode). A reusable 1,024-sample buffer drives the meter every 100 ms. Only the independent, stoppable 1.5-second test tone reaches an output. Peak gain is 0.035. Feature-detect [context routing](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId), media element routing and the [output picker](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/selectAudioOutput). Fall back to system output controls when unavailable.
- The [dialog](../../apps/web/src/device-preview.tsx) releases tracks, contexts, timers, listeners and element bindings on dismissal, page hiding, navigation and unmount. Loss of eligibility, including approval or session invalidation, unmounts the preview. No implicit restart. See the [privacy model](../security/PRIVACY_MODEL.md) for document permissions. No recording, transmission, media snapshots, device logging or persistent device choices.

## Verification

The frozen install reused the existing runtime and dependencies. `pnpm check` passed strict types, Biome lint and formatting, 58 unit tests (including [11 device tests](../../tests/devices.test.ts)), two loopback integration tests and the production build. The isolated `pnpm test:db` run passed 42 PostgreSQL tests. **102 passed, zero failed or skipped.** PostgreSQL 18.7 verified all eight migrations and role restrictions. No development migration was required. `pnpm audit` reported zero advisories.

Isolated Chrome 159 used two synthetic devices and muted output. No personal camera or mic was used.

- Both themes at 320 × 650, 390 × 844, 768 × 1024, 1280 × 720 and 1440 × 900. Checked narrow reflow, keyboard open and Escape, focus return, reduced motion and 4× CPU slowdown. Kept the close action accessible when the dialog scrolls.
- Browser denial, injected missing and busy inputs, device switching, mirroring, a moving meter and stopped and completed tones worked. Synthetic tracks reported 640 × 360, 1280 × 720 and 1920 × 1080 at 20 fps. Reload stayed off. Page freeze released both inputs. Across the preview exercise including five open/close cycles, all 21 tracks ended and all 11 audio contexts closed.
- In three independent contexts the host created and started a meeting, rejected a member with an open preview and approved a guest using both inputs. Entry and cleanup took 738 ms in one throttled observation with 220 ms simulated latency. On reapplication the member entered in 247 ms with a deliberately unresolved camera request. The late track stopped. Lock, unlock, reload, removal and closure converged. All contexts finished without active tracks or audio contexts. These are individual local observations, not latency guarantees.
- After assets loaded, the isolated preview check saw only a bodyless local favicon GET. No external destinations, media transfers, device metadata in payloads, peer connections, recording or application-managed persistent storage were observed. The separate meeting workflow made 106 same-origin requests with no page errors. Browser permission retention is outside application storage.
- Eight ignored synthetic screenshots in `.cache/device-review/` cover default, active, denied, narrow, tablet and mobile states. Labels are masked. The temporary browser profiles, test server, script and stopped database trial were removed. The development cluster and existing evidence were preserved.

## Resources

Node gzip counts each production asset separately, consistent with the [previous baseline](STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md). The initial sum includes HTML, shared CSS and initial SVGs. The preview shares the existing stylesheet to keep the loopback shell compatible. Its JavaScript is deferred until requested.

| Bytes gzip | Before | After |
| --- | ---: | ---: |
| Entry JavaScript | 74,652 | 74,659 |
| Initial static total | 85,664 | 86,769 |
| Meetings on demand | 8,817 | 9,171 |
| Preview on demand | — | 5,475 |

Cold local Chrome measured 287,948 B over nine requests including bootstrap, excluding the development update stream. Production assets passed the server-only marker and private configuration scan. The operation budgets passed. Free disk measured 15,347,020 KiB initially and 15,334,064 KiB after trial cleanup. Checkout allocation grew from 1,080,328 to 1,081,308 KiB before this report, including 896 KiB of retained screenshots. Free disk is a volume-wide measurement. Additional spend ₹0.

## Remaining physical-device checks

Only run with informed, explicit local opt-in. Use a private setting and avoid retaining any real camera or microphone data.

- [ ] Test Chrome, Safari and Firefox on desktop, iOS and modest Android hardware. Check grant, denial, OS revocation, backgrounding and indicator release after admission, logout and tab close.
- [ ] Switch front, rear and USB cameras. Verify orientation, mirroring, actual dimensions, low-light performance, hot unplug and busy-device recovery without automatic capture.
- [ ] At low system volume check built-in, wired and Bluetooth output routing, stop behavior, meter response and absence of microphone feedback. Muted synthetic playback cannot verify audibility or signal processing quality.
- [ ] Check native permission sheets, keyboard and screen-reader announcements, rotation, battery demand and thermal behavior on physical devices. Review HTTPS deployment policy separately. Meeting media transport and all remaining [roadmap gates](../roadmap/IMPLEMENTATION_ROADMAP.md) stay open.

## Manual staging inventory

18 files. Exclude local databases, evidence, profiles, builds and caches.

```text
PROGRESS.md
README.md
apps/web/src/account.tsx
apps/web/src/device-preview.tsx
apps/web/src/devices.css
apps/web/src/local-devices.ts
apps/web/src/meetings.tsx
apps/web/src/preview-audio.ts
apps/web/src/style.css
docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/engineering/TESTING_STRATEGY.md
docs/reports/STAGE_02_3C_DEVICE_PREVIEW.md
docs/roadmap/IMPLEMENTATION_ROADMAP.md
docs/security/PRIVACY_MODEL.md
tests/devices.test.ts
tests/integration/workspace.test.ts
tools/dev.ts
```

Suggested commit `feat(web): add private pre-meeting camera and microphone preview`.
