# Initial defensive threat model

Assets include live media, room authority, device control, code, candidate records and spending capacity. Treat browsers, invited members, provider callbacks, uploaded files and runner output as untrusted. Consider a malicious guest, compromised host, curious operator, stolen device, hostile dependency and automated quota abuser.

| Exposure | Required defense and verification | Residual risk |
| --- | --- | --- |
| Impersonation, forwarded invitation or guessed code | Label guest identity, use high-entropy expiring invitations, throttle code attempts and check waiting room admission after lock | A host can admit the wrong person |
| Session theft or host escalation | Rotate sessions, require fresh authentication for sensitive changes, reject client role claims and test revoked devices | Compromised endpoints can act before detection |
| Pre-registration, replay, address substitution or delayed delivery | [Bind issuance](SESSION_SECURITY.md) to current credentials and the issuing session. Replace the password and revoke devices atomically. Match delivery acknowledgment to the current digest. Exclude proofs from backups | Real delivery, phishing, inbox compromise, account reclaim and stale restore reconciliation remain unproven |
| Recovery enumeration, deliberate lockout or stale backups | [Separate reset proof](SESSION_SECURITY.md), generic asynchronous receipt, selector-gated attempts, same password work, atomic revocation and [restore reconciliation](../engineering/DATABASE_DEVELOPMENT.md) | Saturation can suppress delivery. Process quotas do not prevent distributed abuse. Block reopening without fresh independent markers |
| Provider mix-up, login CSRF, identity linking by email, stale or replayed callback | [Distinct redirect paths and session-bound state](SESSION_SECURITY.md), PKCE, signed Google claims or authenticated GitHub ID. Recheck the current account after exchange. Only explicit password-confirmed linking with fresh provider proof | No live provider tests or asynchronous provider revocation feed. Suppress query logs at every proxy before enabling |
| Passkey phishing, substituted handles, replay, stale key after restore or counter anomaly | [Exact RP and origin](SESSION_SECURITY.md), verified user presence, signed challenge, browser-bound claim, immutable owner lookup and final epoch check. Exclude every passkey table from restore. Reject suspicious counters and allow independent fallback. Synced manager compromise and same-origin malicious script remain risks |
| Cross-room event, breakout or hiring leak | [Scoped projections](AUTHORIZATION_MATRIX.md) and revision checks on moves. Deny blind moderation. Reauthorize each future artifact and media subscription independently | Main-room identities are shared before grouping and after return. An organizer can misassign users. Prior observations, in-flight replies and exported copies cannot be erased |
| Stale watches, malicious labels and subscription floods | Bind [watches](../architecture/decisions/ADR-0008-meeting-updates.md) to browser authority. Recheck on wake, escape labels as text, cap outstanding work and require membership revisions | Timing may reveal room activity. A new anonymous identity can evade a prior removal. Browser suspension and overload can outlast grace |
| SFU access, false key substitution or downgrade | Bind authenticated membership to keys, rotate epochs and reject mixed security modes. Test late joins and removals | Timing, IP addresses and traffic volumes remain visible |
| Covert recording or AI forwarding | Separate affirmative grants, visible state and immediate stop. Inspect traffic under denied consent | External cameras and modified clients remain possible |
| File payload or terminal escape | Quarantine files, isolate origins and runners, deny network and credentials, test resource exhaustion | Browser and runtime defects remain |
| Helper misuse | Separate view/control, local termination, no unattended recovery. Rehearse network loss | Authorized views may reveal incidental data |
| Supply-chain compromise | Review lockfile, scripts, provenance and advisories. Rebuild a known revision | Upstream compromise may precede alerts |
| Relay abuse or room flooding | Expire credentials, limit creation by account, network and room, reserve quotas and reject replay | Distributed abuse can deny legitimate access |

## Instant meeting boundaries

A forwarded locator can draw unwanted requests. Keep links in fragments, strip immediately, validate exact origin and shape, require an explicit protected POST and return the same unavailable result for failed lookups. A shared network can exhaust the [local quota](SESSION_SECURITY.md). Single-process limits and one database bucket need distributed review before public traffic. Clipboard history, screen capture, hostile extensions and compromised loopback services remain risks.

Losing a restricted host credential requires abandoning that room. Close active rooms on loss of control contact, fence sponsored hosts on logout and deny old membership revisions. Recovery excludes all room and invitation rows. Monitor purge latency and stale admission failures without logging locators or account identifiers.

## Incident procedure

The maintainer triages scope and affected rooms, disables risky issuance, revokes grants and isolates affected components. Preserve minimal redacted evidence with restricted access and expiry. Rotate exposed secrets, identify affected users, assess notification duties and coordinate private disclosure. Restore from a validated clean state, reapply deletions, test the original failure and record corrective actions before reopening. See [reporting](../../SECURITY.md).

## Boundary checks before pilots

- Browser to application origin. Simulate a stale service worker and account switch. Require no cached room responses, invitation material or previous panel state. A compromised application origin can still deliver hostile code.
- Control service to provider. Replay a signed callback after removal and interrupt revocation delivery. Require idempotent handling, bounded session expiry and reconciliation before readmission.
- Editor to repository and runner. Open a hostile preview and revoke access during execution. Verify that no repository token or private test fixture reaches the preview and that active jobs stop.
- Operator to storage. Restore a backup after deletion and simulate a support export. Require scoped, audited access and deletion replay before records become readable.

## Stage 2.0 abuse cases to carry into integration

- **Login collision and stale authority.** Present a matching email from a different issuer, replay a retired cookie during renewal and submit an old host action after transfer. Require [explicit linking and epoch checks](SESSION_SECURITY.md), no leaked device handles and zero stale decisions. A stolen current session remains dangerous before detection.
- **Conflicting handoffs.** Race acceptance against itself, account loss and moderation. Even a co-host who learns the offer ID lacks the recipient's bound session. Check [serialized ownership](../architecture/TRANSACTION_PROTOCOL.md), discard stale projections and recover an ambiguous response from the primary. A copied invitation remains a request path. The new host can rotate it.
- **Preview and identity churn.** Preview a QR link, reuse a consumed target invitation, race revocation and return with a new guest label. Require zero preview side effects, generic failures, capped requests and fresh approval. A new anonymous principal can evade a prior block. Test an address with no verified account, a forwarded targeted QR and a different session retrying a pending use. Never reveal the lookup result. Hold the organizer lock across reschedule and cancel races. Confirm old links fail and stale plans cannot launch.
- **Last-seat race and outage.** Exercise the [transaction protocol](../architecture/MEETING_LIFECYCLE.md) across lock waits, worker restarts and stalled cutoff delivery. Deny new grants under uncertainty. A disconnected provider may retain traffic until its tested lease cutoff.
- **Confused privileges.** Reuse the same pool connection across organizations. Attempt to read a panel note as a host or request input control as a workspace collaborator. Verify the [matrix](AUTHORIZATION_MATRIX.md) across reads, writes, subscriptions and caches. A process holding several credentials remains a shared compromise boundary.

## Stage 2.4 · Media trust and processing boundaries

Proposed supplement to [media authority](../architecture/decisions/ADR-0010-media-authority.md) and the [permission matrix](AUTHORIZATION_MATRIX.md). Never infer media participation from the local device preview. The issuer and SFU both enforce track scope. Test using a modified client, stale device credentials, breakout moves, disallowed sources, provider replay and removal during renegotiation.

### Protected media gate

[WebRTC security architecture](https://www.rfc-editor.org/rfc/rfc8827.html) protects links. A transport-terminating SFU can access content without an additional endpoint layer. Label transport-only experiments explicitly and use synthetic content. In protected mode require independently authenticated endpoints and encrypted audio, camera and future screen frames before publication. Unsupported peers must stay out of the protected media and key group. No silent downgrade or temporary plaintext while keys load.

Compare an audited SDK integration with [encoded transforms](https://www.w3.org/TR/webrtc-encoded-transform/) and reviewed [SFrame](https://www.rfc-editor.org/rfc/rfc9605.html) plus [MLS](https://www.rfc-editor.org/rfc/rfc9420.html) implementations. SFrame leaves key distribution to the application. A shared room password, invitation fragment or SDK encryption flag cannot establish roster integrity or individual revocation. No custom cryptography. Test WebKit, Firefox and Chromium support, sender authentication, replay rejection, simulcast/SVC routing metadata, keyframe recovery and transform overhead on every protected codec.

1. Bind a device public credential to the authenticated account or room-only guest session, membership revision and room generation. Keep private material on the approved endpoint. Guest verification authenticates a temporary device and never proves the claimed name. Require an independently verifiable roster, such as a reviewed transparency service with consistency proofs or a separately authenticated comparison of group credentials. The trust anchor and usable guest verification ceremony remain open. An untrusted signaling server must not add a silent recipient.
2. Use a distinct group per room and breakout. Check sender, device, audience and epoch before adding a member. Publish only after an authenticated group transition. On join, leave, removal, device replacement or compromise, suspend affected forwarding and processing, invalidate old rights, change epoch and resume only for confirmed members. Reject old epoch replay. Test late joiners against prior content and removed devices against future content. Destroy retired keys, stale transforms and buffered plaintext. On state loss rejoin through fresh proof. Never restore live keys from database backups.
3. A partitioned publisher may learn of removal late. Measure the pre-cutoff window and use the [independent lease](../architecture/decisions/ADR-0010-media-authority.md) at the trusted forwarding boundary. A malicious SFU may retain or replay ciphertext. Test withheld roster changes and block protected release unless independently fresh authorization and rekeying meet the exposure bound. Neither cryptography nor removal erases already received content.

### Adjacent features

- Effects and optional gesture processing run before encryption locally. Discard frames and landmarks, shed optional work before speech. Never use images for identity or recruitment scoring.
- Local captions and translation use only authorized plaintext at an endpoint after decryption and the applicable consent. Treat derivative text, speaker identity and synthesized output as separate protected resources. Gate late joins and language changes. No plaintext processor, mixing, relay recording or external AI in protected rooms. Disable chat, files or other channels without separately demonstrated protection.
- Local recording requires a named authorized recorder and affirmative, purpose-specific consent from everyone affected. Pause on roster or consent change. Stop on withdrawal. AI consent is separate. Keep exports local under [retention rules](DATA_CLASSIFICATION.md). No raw content in observability, tests with real participants, support logs or backups.

### Observable metadata

Even with frame protection, network peers may see addresses, timings, stream sizes and routing identifiers. Limit signaling and relay access to assigned operators, rotate room-local aliases, filter ICE candidates and avoid speaker-level extensions unless permitted. No raw SDP, IPs, candidate strings, SSRCs, labels, credentials, frame data, device IDs or per-speaker histories in logs. Test crash reports, browser errors and processor defaults.

Keep rolling local aggregate counters in memory for ≤60 s and discard on exit. No default uploads. For separately consented performance studies, aggregate at source into coarse histograms by approved build, test profile and broad client class. Suppress cells below 20 participants and identifying combinations. Limit access to the performance reviewer and expire test aggregates after seven days unless a separately reviewed schedule applies. Use synthetic runs for high-cardinality correlation. Preserve minimal unrelated security audit obligations. Require deletion evidence and processor approval before any public pilot.
