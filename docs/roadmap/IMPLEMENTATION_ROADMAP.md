# Implementation roadmap

Stages are proposed authorization boundaries. Scope stays committed when a gate is blocked.

| Stage | Work and exit evidence |
| --- | --- |
| 0 | Requirements, audit, proposals and validation. No application |
| 1 | [Local foundation verified](../reports/STAGE_01_FOUNDATION.md) · pinned workspace, diagnostics, API, automated checks and install measurements. Human review and hosted CI pending. No provider provisioned |
| 2.0 | [Identity foundation](../reports/STAGE_02_0_IDENTITY_FOUNDATION.md) · architecture and local policy evidence. No database or authentication service |
| 2.1 | [Database foundation](../reports/STAGE_02_1_DATABASE_FOUNDATION.md) · local PostgreSQL trial, migrations, least privilege, concurrent reservations, revocation, restart and logical recovery. Human review and hosted CI pending |
| 2.2A | [Session foundation](../reports/STAGE_02_2A_SESSION_FOUNDATION.md) · internal opaque sessions and revocation with synthetic identities. Account login follows separately |
| 2.2B | [Local accounts](../reports/STAGE_02_2B_AUTHENTICATION.md) · password sign-up, sign-in, restoration and logout. No verified email, recovery, federation or meeting grant |
| 2.2C-1 | [Account security](../reports/STAGE_02_2C_1_ACCOUNT_SECURITY.md) · browser sessions, remote sign-out, password changes and bounded cleanup |
| 2.2C-2 | [Accessible design system](../reports/STAGE_02_2C_2_DESIGN_SYSTEM.md) · responsive authentication and settings |
| 2.3A | [Local meeting foundation](../reports/STAGE_02_3A_MEETING_FOUNDATION.md) · instant lobby, host start, registered-audience links and codes, pending requests and closure |
| 2.3B | [Local guest admission and moderation](../reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) · control presence, waiting room, verified delegation, locking, removal and recovery |
| 2.3C | [Optional local device preview](../reports/STAGE_02_3C_DEVICE_PREVIEW.md) · camera, mic level and speaker checks before entry. Physical hardware and cross-browser validation remain open |
| 2.4 | [System architecture and performance specification](../architecture/MEDIA_ARCHITECTURE.md) · proposals and workload calculations only. No passing media gate |
| 2.4-R1 | [Operating envelopes](../infrastructure/MEDIA_CAPACITY.md), [cutoff feasibility](../architecture/decisions/ADR-0010-media-authority.md) and [evidence ladder](../engineering/MEDIA_VALIDATION.md) · design review only |
| 2.5D-2A / 2.5D-2A-R | [Product scope](../business/PRODUCT_STRATEGY.md), [service limits](../business/BUSINESS_MODEL.md), [cost methodology](../business/UNIT_ECONOMICS.md), [tenant isolation](../business/COMMERCIAL_ARCHITECTURE.md) and [validation](../business/CUSTOMER_VALIDATION.md) · documentation only |
| 2.5D-2B | [Local breakout rooms](../reports/STAGE_02_5D_2B_BREAKOUT_ROOMS.md) · verified organizer, individual and batch assignment, scoped roster, explicit entry, return and handoff. Production delivery and media gates remain open |
| 2.5D-3 | [In-room renewal](../reports/STAGE_02_5D_3_SESSION_CONTINUITY.md) · local idle rotation, scoped delegation proof and controlled 40-minute timeline. Elapsed-time and distributed failure gates remain |
| 2.5E | [Local scheduling](../reports/STAGE_02_5E_SCHEDULING.md) · reusable templates, scoped invitations, first-party QR, lobby windows and atomic launch |
| 2.5F | [Independent engineering audit](../reports/STAGE_02_5F_ENGINEERING_AUDIT.md) · expired owner reconciliation, response isolation and route limits. Conditional recommendation for a separately authorized synthetic feasibility trial only. Stage 2 release gates remain open |
| 2 · remaining gates | Complete mailbox verification, recovery, organization identity, production scheduling and template recovery, time-zone compatibility, invitation delivery and abuse controls, production enforcement of admission and breakout isolation. Demonstrate denial and revocation across R1, R2 and I1 before advancing |
| 3A · safety stop | [Synthetic preflight](../reports/STAGE_03_A_MEDIA_PREFLIGHT.md) · owner exception covers this trial only. Require observed independent cutoff and control headroom before any media packet run. No Stage 2 production gate waived |
| 3A-R1 · hold | [Counter and burst trials](../reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md) · retain the original overload failure. Require worker and relay expiry, bounded downstream queues, independent observation and qualified control pressure before resuming synthetic WebRTC. No Stage 3B authorization |
| 3A-R2 · decision | [Offline sequence and reopening criteria](../architecture/decisions/ADR-0012-media-qualification.md) · synthetic codec traces and control timing can proceed independently. Require maintained forwarding and relay enforcement with observable cutoff before any network media |
| 3A-R3 · offline | [Directional adaptation and codec evidence](../reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) and [hybrid browser checks](../engineering/OFFLINE_BROWSER_MATRIX.md) · verify actual layer control, consent, physical devices, relay and receiver behavior only after the existing safety gates. Control timing and native expiry remain open |
| 3A-R4 · secure device lab | [Temporary HTTPS delivery](../architecture/decisions/ADR-0013-device-lab-delivery.md) · validate actual iPad/iPhone browser configurations and remove temporary trust after separately authorized runs. Independent forwarding qualification remains open |
| 3A-R5 · offline codec optimization | [Device findings and measured fallback](../reports/STAGE_03_A_R5_ADAPTIVE_CODECS.md) · repeat matched paced trials on Apple and budget Android hardware. Qualify thermal stability, accessible quality, cold starts, speech and negotiated transport separately. ADR 0012 remains in force |
| 3A-R6 · offline conformance | [Forwarding decision](../reports/STAGE_03_A_R6_FORWARDING_QUALIFICATION.md) · screen a maintained guard for worker and relay coverage, then qualify with independently observed inert counters and control load before a separately cleared call |
| 3 | Cross-network SFU pilot, controls and reconnection. Compare real audio, relay and cost data |
| 4 | Consent, sharing, recording and encryption review. Prove isolation and deletion |
| 5 | Multilingual V1 and local effects. Publish per-task evidence and fallbacks before V1 |
| 6 | Full browser IDE and collaboration. Gate execution separately on sandbox review |
| 7 | Recruitment and specialized modes. Prove panel separation across rounds |
| 8 | Retired scope. Remote desktop viewing and control are permanently excluded. Stage numbering is retained for historical references |
| 9 | Release qualification across modes. Validate 100 simultaneous real participants including the host for 40 minutes, accessibility, incident drills and hard spending controls |

Review the [matrix](../product/FEATURE_MATRIX.md) at each gate. Do not represent a partial pilot as full product readiness.

**Permanent exclusion.** Remote desktop viewing and control are outside Together Meet. Earlier Together Assist references in the [matrix](../product/FEATURE_MATRIX.md), [attended journey](../product/USER_JOURNEYS.md), [acceptance item 7](../product/ACCEPTANCE_CRITERIA.md) and [security documentation](../security/SECURITY_REQUIREMENTS.md) are historical, with no active implementation or release gate. Participant-selected screen sharing, collaborative editing and the full isolated browser IDE remain separate commitments.

**Release evidence.** A 50-person exercise is a proposed pilot only. It cannot replace the 100-person, 40-minute release requirement or waive identity, admission, language, consent, accessibility, protected-media and operational gates. Follow the [measurement protocol](../business/CUSTOMER_VALIDATION.md) and [spending controls](../infrastructure/COST_ANALYSIS.md) before any public test.

## Product-wide UI/UX milestone · deferred

Reserve comprehensive visual redesign, illustration changes, decorative motion and nonessential styling refinements for a separately authorized review across the product. Record specific opportunities here as they arise. Evaluate shared components across representative workflows against the [design system](../design/DESIGN_SYSTEM.md), [accessibility requirements](../design/ACCESSIBILITY.md) and [performance budgets](../engineering/PERFORMANCE_BUDGETS.md).

Every feature still ships with usable responsive controls, keyboard access, clear warnings and consent, recoverable errors and browser regression evidence. Fix defects affecting these requirements in the feature milestone.

## Remaining Stage 2, in dependency order

[Stage 2.5A](../reports/STAGE_02_5A_EMAIL_VERIFICATION.md) proves the synthetic challenge lifecycle only. The I1 gate still requires real delivery and independent ownership proof, safe reclaim of a pre-registered address, stale backup suppression and operational expiry. Keep restricted hosting and all existing gates below.

[Stage 2.5B](../reports/STAGE_02_5B_ACCOUNT_RECOVERY_AND_LIFECYCLE.md) exercises signed-out reset, reauthenticated deletion, expiry and stale credential suppression in isolation. I1 remains open. Demonstrate independent current deletion records across disaster recovery, purge scheduling and alerts, private delivery with change notifications, shared abuse controls and a safe path for an identity whose old verifier was discarded. Keep visual refinements in the product-wide UI/UX milestone.

[Stage 2.5C-1](../reports/STAGE_02_5C_1_EXTERNAL_AUTHENTICATION.md) verifies isolated provider sign-in and explicit linking with signed Google freshness evidence. I1 still requires live provider qualification, a defensible fresh-proof path before GitHub linking, independent user notifications, revocation handling, restore and suspension operations. Preserve existing identity and delivery gates.

[Stage 2.5C-2](../reports/STAGE_02_5C_2_PASSKEYS.md) proves the isolated localhost ceremony with Chrome virtual authenticators. I1 still needs a dedicated HTTPS origin and RP, physical and synced passkey tests across platforms, incident and lost-key procedures, recovery and deletion drills with current independent revocation records, abuse monitoring and accessibility review. Keep organization and federation gates open.

[Stage 2.5D-1](../reports/STAGE_02_5D_1_HOST_TRANSFER.md) covers atomic handoff on a single PostgreSQL primary with local password proof. R1/R2 still require failure recovery across processes, elapsed-time continuity on suspended and mobile browsers, independent media cutoff and all cross-room gates below.

These work packages prioritize existing requirements. None authorizes infrastructure or the next implementation.

| Priority | Scope | Exit evidence required |
| --- | --- | --- |
| P0 · I1 | Verify mailbox control, recovery, reauthentication, device and global invalidation, deletion and abuse limits. Resolve [authentication strategy](../architecture/decisions/ADR-0007-authentication-strategy.md). | Deny unverified ownership, stale recovery, cross-account linking, restored grants and role escalation. Prove retention, backup suppression and a viable zero-spend delivery boundary. |
| P0 · R1/R2 | Harden instant admission for production, shared quotas and revocation delivery, handoff across process failures, idle continuity, child-room and breakout isolation. Preserve anonymous restrictions. | Race transfer, lock, removal, seat 100, restart, clock regression and moves. One root seat, no dual authority, verified cleanup and zero unauthorized delivery. Demonstrate an elapsed 40-minute control session with explicit renewal, interruption and real browser suspension. |
| P1 · R1 | Scheduling, time zones, cancellation, templates, QR and targeted invitations, scope, rotation and expiry. | Preview never consumes a use. Test daylight changes, forwarded targeted links, concurrent redemption and cancellation. No secrets in templates, logs or external QR services. |
| P1 · I1 | Google, GitHub, passkeys, explicit linking, organization lifecycle and tenant roles. | Verify consent, provider callbacks, lost-device handling, org removal and malicious tenant boundaries. No inherited private content. |
| Exit | All R1, R2 and I1 matrix rows, accessibility, recovery and privacy. | Reconcile every denial path, remaining dependency and cost veto with the maintainer. Unavailable infrastructure leaves a blocked gate. No silent scope reduction. |

## Prototype order after Stage 2 clearance

1. **Stage 3 feasibility, before provider commitment.** Approve a pinned, cost-bounded, synthetic-only trial. Prove the [cutoff experiment](../architecture/decisions/ADR-0010-media-authority.md) first with two endpoints, then add an unaffected receiver and run the complete fault matrix. Test protected frame and key feasibility on each browser early. Fail on unbounded forwarding, plaintext fallback or spend exposure.
2. **Stage 3 comparison.** Run identical direct, forced relay and restricted-network traces for [candidate SFUs](../architecture/decisions/ADR-0009-media-pilot.md). Compare actual battery, endpoint codec coverage, speaker overlap, worker saturation and charged bytes. Reconcile the [model](../infrastructure/MEDIA_CAPACITY.md). Record a new decision with rejected candidates and signed-off evidence before implementation.
3. **Stage 3 integration and scale.** Rehearse authorized connection, switching, handoff, data saver, recovery and recovery storms. Ramp the [test cells](../engineering/MEDIA_VALIDATION.md) and include R3, R4, R6 and V2 before exit. Passes apply only to tested populations and modes.
4. **Stage 4 and release.** Prove protected media, file boundaries and local recording consent before enabling those modes. Repeat after language, collaboration or processor changes. Keep all later stage gates above, including independent security reviews and real Stage 9 acceptance.

## Media risk register

Open as of 2026-12-22. Owners are proposed review roles. Critical risks veto the affected trial or release. High risks block the affected performance or deployment claim. Record closure evidence in the next decision.

| Severity | Failure and owner | Required evidence or safe response |
| --- | --- | --- |
| Critical | Replayed grants, split ownership or orphan forwarding · security | Partition the control path and stall the worker controller. Fence every packet path before deadlines. Disable media if unprovable. |
| Critical | Key substitution, stale roster or guest impersonation · identity | Independent trust anchor, epoch and downgrade tests across devices. Keep protected mode closed until verified. |
| Critical | Open relay, unexpected billing or disallowed region · operations | Denied destination tests, processor review and hard prepaid limits including reconnects. Keep public credentials absent. |
| High | Control burst, idle expiry or lost renewal · backend | Measure root-lock and pool tails, six-second watch recovery, explicit renewal and denial under overload. Never buy continuity by extending authority. |
| High | Single-core worker exhaustion or relay saturation · media | Measure per-packet cost, per-core placement and reserve failover capacity. Reduce offered layout or reassess topology. |
| High | Weak-link speech loss or thermal throttling · client | Blind multilingual overlap tests and physical-device endurance. Disable unsafe upgrades or selector. |
| High | Literal 40-minute overlap conflicts with post-start admission · product | Measure [actual overlap separately](../engineering/MEDIA_VALIDATION.md). Literal 2,400 s occupancy remains blocked under post-start admission. Require owner resolution before qualification. Never move the immutable deadline. |
| High | Insufficient hardware, networks or cohort size · validation | Keep unmeasured tails and the 100-real-person gate open. Synthetic traffic cannot close them. |
