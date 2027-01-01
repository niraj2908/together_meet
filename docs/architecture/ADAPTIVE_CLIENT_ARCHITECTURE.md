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

## Stage 2.4 · Adaptive media proposal

[Evidence and candidate choice](decisions/ADR-0009-media-pilot.md) motivate these **initial experimental settings**. No sender, transport or subscription algorithm runs today. Keep every constraint subordinate to the [media grant](decisions/ADR-0010-media-authority.md), browser support, user choice and the SFU's congestion feedback. The [worksheet](../infrastructure/MEDIA_CAPACITY.md) prices continuous offers and a mixed-demand sensitivity case. The adaptation loop normally sends less.

### Codec and layer experiments

Prefer negotiated mono [Opus](https://www.rfc-editor.org/rfc/rfc7874.html) at 20 ms, 24 kbit/s speech, testing 16 on narrow uplinks and 32 for clarity. Evaluate [DTX and in-band FEC](https://www.rfc-editor.org/rfc/rfc7587.html) against onset clipping, speech intelligibility, extra bytes and language switching. Avoid stacking redundant protection without measurement. Test negotiated PCMU/PCMA interoperability separately and reprice bandwidth. Never assume an Opus budget for another codec.

Start with [VP8 and H.264 Constrained Baseline](https://www.rfc-editor.org/rfc/rfc7742.html) negotiation. Prototype VP8 simulcast first, then hardware-efficient H.264 where compatible. Test packetization mode, actual codec profile and scalability on Safari. Choose a common validated codec for a track. Offer authorized audio if no video intersection. Never silently transcode protected media. Evaluate VP9/AV1 [SVC](https://www.w3.org/TR/webrtc-svc/) only after codec, layer dependency, encrypted forwarding and battery tests. Simulcast permits independent layer selection with multiple encodes. SVC may reduce duplicated work but requires correct dependency handling and supported modes end to end.

| Camera rung | fps ceiling | Payload ceiling per encoding | Typical use |
| --- | ---: | ---: | --- |
| Off | 0 | 0 | Voice first |
| 320 × 180 | 10 | 150 kbit/s | Thumbnail or constrained |
| 640 × 360 | 15 | 400 kbit/s | Small speaker |
| 1280 × 720 | 24 | 1,200 kbit/s | Focus |
| 1920 × 1080 | 30 | 2,500 kbit/s | Opt-in large focus only |

These are planning ceilings, never guarantees. Default camera off. After opt-in try one 180p encoding once audio is stable. For capable High Quality publishers test 180/360/720. Substitute 1080 for 720 only on explicit preference, real large-tile demand and stable headroom. Never run four simultaneous encodings. If the negotiated set cannot change in place, stay lower until a serialized renegotiation succeeds. Prefer pausing unused encodings after 5 s, rate-limit resumes and verify actual sent layers. Keep capture resolution, encoded resolution, forwarded layer and rendered size distinct.

### Modes and limits

Proposed per-device maxima. Set **send and receive independently**. Choosing a preset sets both, then a user may lower either side or explicitly request a higher tested ceiling. Use the intersection of user intent, actual capability, authorization, budget and current path. Start with both capture sources off. Balanced is the normal ceiling. An unqualified device starts at one 360p15 encoder and one visible decoder or lower. Count every concurrently active encoding and decoded tile, including future shared content.

| Mode | Camera send ceiling | Video receive ceiling | Optional local work |
| --- | --- | --- | --- |
| Voice Only | 0 encoders, release camera | 0 video decoders | No visual effects or speculative AI |
| Data Saver | 1 × 180p10 | 1 × 180p10 | Effects off, defer optional models |
| Balanced | 2 encodings, top ≤720p24 | 1 focus ≤720p24 + 3 × 180p10 | One opted-in effect only with measured margin |
| High Quality | 3 encodings, top ≤1080p30 | 1 focus ≤1080p30 + 8 × 360p15 | Require measured headroom for each optional task |

Voice Only still needs microphone opt-in to speak. Stop is immediate. Never reopen a released device on upgrade, navigation, layer demand or recovery. Pause an existing enabled track only with a visible capture indicator and local stop. Require explicit user action to lift a user cap. Never sacrifice text, keyboard focus, accessible controls, pinned interpretation or enabled accessibility captions to restore decorative video. If a requested accessibility service cannot run, disclose that, offer a lower-cost accessible alternative and preserve consent. AI always needs its own approval. No hidden server fallback.

### Bounded audio

Apply [per-source wire pricing](../infrastructure/MEDIA_CAPACITY.md) independently to each receiver. A sender publishes at most one microphone. Cap remote audio decoders at four for the initial trial across all modes. Count every open delivery including silence, transition overlap, interpreter and pinned audio. K is the largest prefix of the authorized priority order fitting the receiver's measured CPU, both bandwidth constraints below and four slots. Never use camera visibility to mute speech.

1. Prefer explicitly selected interpretation or speakers, then ongoing speech, then the next requested floor in stable order. An accessible picker lists authorized choices and announces which are audible. Switching cannot expand membership or enable someone else's mic. If every eligible open source fits, keep them subscribed through pauses. Verify two-way overlap before qualifying conversation.
2. In a room with excess potential talkers reserve one of K slots for a change when K ≥ 2. Pre-authorize and subscribe the next selected speaker **before speech**, wait for decoder readiness and signal ready. Keep the incumbent until 300 ms of quiet or explicit handoff. Count both during overlap. Release the old path before allocating another slot. If all slots are pinned or talking, queue only the latest requested change and offer a named replacement. For K = 1 use explicit break-before-make with a visible gap. For K = 0 suspend video, report audio unavailable and offer control-only participation or retry.
3. For open conversation, a level change detected after speech starts cannot recover unsent syllables. Never wait for the 600 ms visual-speaker threshold to route speech. Use continuous delivery or an agreed, pre-armed turn-taking mode. Never buffer plaintext or replay earlier audio to a new recipient. If no spare or trusted signal exists, mark limited listening, identify omitted sources and offer manual selection. Count missed onsets and omitted turns as failures of full conversation. Do not present a successful limited mode as a pass for unrestricted overlap.
4. Only use coarse transient [audio levels](https://datatracker.ietf.org/doc/html/rfc6464) as untrusted hints when expressly permitted. Prefer local activity on already authorized playback. In protected mode never inspect content at the SFU, expose new level metadata, decrypt for ranking or silently add a listener. Without consent use explicit pins and floor requests. Revalidate both endpoints and key epoch before every change. Withdrawal or invalidation cuts delivery immediately and overrides dwell.

### Policies and signals

- Rank allowed visible tiles by explicit pin, future shared content, recent active speaker, other visible peers and stable subscription order. Use tile CSS dimensions with pixel ratio capped at 1.5, choosing the smallest sufficient layer that fits. Change active-speaker focus only after 600 ms of activity and ≥3 s dwell. Disable nonvisible subscriptions after 1 s. A visible picture-in-picture surface can count as one tile. On hide suspend hidden video and discretionary work without faking a disconnect. On return obtain current control and leases before requesting a low layer. Never automatically reacquire a stopped device.
- Use [native WebRTC](https://www.w3.org/TR/webrtc/) congestion control and pacing. [RFC 8836](https://www.rfc-editor.org/rfc/rfc8836.html) motivates avoiding delay growth and starvation. Application changes are coarse upper bounds on encoding activity, fps, bitrates or requested layers. No custom packet pacing, SDP rewriting, contention probes or forced minimum bitrates. Serialize parameter changes, re-read settings and back off on rejection. If layer control is missing, pause a whole video subscription or stop video with an explanation.
- Collect [stats deltas](https://www.w3.org/TR/webrtc-stats/) every 2 s per transport with one outstanding sample. Uplink uses sender encoding time, CPU limitation and SFU receiver feedback on this user's publications. Downlink uses local inbound loss, jitter, concealment, decoded drops and SFU per-receiver send estimate. RTT is a shared congestion hint, never sole attribution. Discard stale reports (>6 s), counter resets and incomplete intervals. A candidate-pair outgoing estimate is aggregate payload capacity. Do not substitute incoming throughput for available downlink. For each direction independently normalize estimates to payload kbit/s. Use the lower of the current minimum valid native/SFU estimate and its EWMA (new weight 0.3). For each candidate set check two ceilings. Wire demand including h must fit W from the worksheet when link rates are known. Independently require payload demand to fit 80% of the native payload estimate when available. Apply each margin once to its own raw estimate. Never subtract headers twice or treat observed throughput as headroom. Price actual audio caps and the reserved transition, then fit the sum of active video layers or subscriptions. Where path capacity is unknown, start one selected voice conservatively and require evidence before adding another. A failed audio budget suppresses video immediately. Report which voices cannot be carried.

### Controller sketch

[Stage 3A development tests](../../tests/media-preflight.test.ts) exercise independent direction ceilings, audio fit, loss, stalled telemetry, recovery and explicit stop against synthetic samples. A ceiling is permission to consider a layer only. No capture, codec negotiation, impairment or delivered-quality claim follows from the replay.

[Stage 3A-R3](../reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) uses the same [quality thresholds](../../apps/web/src/media/quality.ts) from [Adaptive](../../apps/web/src/media/adaptive.ts) and the preflight tests. Use one instance per direction. Enable explicitly for a current generation and pass only permitted, already enabled demands on every decision. Stop on loss or withdrawal. Null means discard the plan. Pass fresh worst-stream observations in milliseconds, percentages and kbit/s, with null for unknown capacities. The caller must supply queue trends and qualified slot limits, discard obsolete results and revalidate before any action. A selected tile or speaker expresses demand only. No readiness, consent, timed handoff or credential is created here.

**R5 offline selection.** [Assess and recommend](../../apps/web/src/media/codec.ts) consume only current, compatible, authorized configuration observations. Supply the directional plan's remaining limits for one voice and one focus stream after other reservations. Clear evidence on environment or authority change. Keep the latest result for each exact codec, height, fps and target rate within the last 64 observations. [Trial filters](../engineering/PERFORMANCE_BUDGETS.md) exclude incomplete, late and unsupported runs. Reserve Opus first. A missing required audio candidate yields control only. Filter video by minimum readable size and frame rate, slot availability, CPU allowance where provided, and both wire and native ceilings. AV1 requires opt-in. Prefer higher eligible resolution then cadence, lower measured CPU if budgeted and lower warm latency. Retain a viable current codec until upgrade readiness. A change is advisory only. Require fresh consent, negotiated compatibility and receiver validation before any future application.

On initial strain shed effects and extra tiles or encodes, cap video at 15 fps without crediting unproven byte savings, then apply the existing resolution steps. Restore cadence after ten clear votes, delivery and 20 s without strain. An explicitly compatible voice can request a narrow 16 kbit/s alternative when its normal rate fails. Keep that choice for at least 20 s since the last shortfall and require healthy delivered evidence before upgrading. Withdrawal and hard ceilings still take priority. No new permission or device activation follows.

```text
every 2 s, for each direction independently
  intersect authorized, requested and locally sustainable modes
  if permission lost or stop requested: stop affected source now and skip it
  if stale authority: pause, enforce independent cutoff, reconcile and return
  if no valid samples: clear recovery streak, apply missing-data rule and return
  severe = audio concealment > 5% or loss > 8% or speech gap >= 300 ms
           or authorized audio exceeds a valid budget
  strained = loss > 3% or jitter > 40 ms or drops > 8%
             or CPU limited or total video exceeds allowance
             or (RTT > 350 ms and queue delay rising over 2 samples)
  healthy = loss < 1% and jitter < 25 ms and concealment < 1%
            and drops < 3% and no resource pressure
  if severe: pause video immediately, reset streaks
  else if strained for 2 samples: take one downgrade step, reset streaks
  else if healthy for 10 consecutive samples and 20 s since last change
          and the next aggregate fits applicable budgets:
      allow one requested step, restart healthy streak
  apply at most one non-emergency transition per direction in 4 s
  verify delivered result before another increase
```

Downgrade independently. Strip optional effects and inference, pause unrequested encodings or hidden tiles, drop thumbnails, reduce focus fps and resolution, then suspend video. Skip straight to the necessary reduction when a hard limit fails. Preserve selected speech first. Reset healthy streaks on path change, missing observations, pressure or any transition. Restore voice first, then a single requested layer per 20 s of continuous health, adding effects last. Hold the current level between thresholds. UI stop, lease loss and cost enforcement bypass every cooldown.

Apply the worst live audio stream in the relevant direction. Treat optional metrics as unknown, never zero. Use directly observed sender or receiver feedback where a browser counter is missing. A healthy vote requires current loss, jitter and applicable audio evidence plus decode or encode health for active video. With no estimate, hold a previously safe level while independent observations remain healthy. Permit one explicitly requested lowest-rung trial after stable audio, cancel on degradation. With no video demand, avoid requiring video counters for audio recovery. After missing observations for three intervals (6 s) fall back to audio with a visible retry. Stop publishing on device loss. Catch-up after background suspension runs once. Automatic restoration only applies to still-authorized, still-enabled tracks.

For CPU pressure use three consecutive samples above 80% of the frame time for encoding/decoding (Δtotal encode or decode time divided by frames processed, compared with 1/fps), repeated long tasks (>200 ms total per 2 s) or repeated browser CPU-limitation reports. Remove effects and slow optional inference before reducing fps, layers and tile count. If both sides struggle, reduce both independently. Bound buffers, detach idle elements and stop enhancement workers on pressure. Honor explicit low-power mode. Battery and thermal APIs are not assumed. Treat sustained performance decay as a reason to reduce work, not a temperature reading. Use [Media Capabilities](https://developer.mozilla.org/en-US/docs/Web/API/Media_Capabilities_API) only for actual negotiated candidates, never inventory hardware, retain device scores or fingerprint browsers. Verify hysteresis and energy on the [validation matrix](../engineering/MEDIA_VALIDATION.md).
