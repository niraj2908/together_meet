# Engineering progress

## Stage 3A-R6 · 2027-01-02

[Forwarding qualification](docs/reports/STAGE_03_A_R6_FORWARDING_QUALIFICATION.md) adds a candidate adapter contract, paired lease and queue checks, virtual fault replay and independent counter reconciliation. 141 unit and six integration tests passed, plus five reported PostgreSQL control tests. No actual egress was measured. Keep the network media hold.

## Stage 3A-R5 · 2027-01-01

[Physical findings and adaptive codecs](docs/reports/STAGE_03_A_R5_ADAPTIVE_CODECS.md) records the owner's Apple observations separately from instrumented local trials. Timestamp and sample coverage, startup and paced measurements now inform advisory codec choices. Narrow Opus requires explicit compatibility. All 36,000 withheld markers in six nominal traces fell below the existing speech floor. `pnpm check` passed 128 unit and six integration tests. Chrome and macOS WebKit lab checks passed. Repeat the revised tests on physical devices before qualification. No network media, device capture or Stage 3B clearance.

## Stage 3A-R4 · 2026-12-31

[Temporary HTTPS lab](docs/architecture/decisions/ADR-0013-device-lab-delivery.md) with [owner setup and teardown](docs/engineering/OFFLINE_BROWSER_MATRIX.md). The iPad data URL was insecure in both owner-tested browsers. Chrome reproduced the block. The page separates trust, API availability and configuration support. Its optional sequential suite tests Opus and four 180p configurations with a 20 s overall watchdog, 200 ms between jobs and stops for interruption, pressure, incomplete output, a sampled queue of eight or one job taking ≥6 s.

`pnpm check` passed 119 unit and six integration tests including real loopback TLS. Chrome completed all five suite configurations. Standalone macOS WebKit completed four and rejected the AV1 encoder configuration. Both used local file launches. No private listener, real capture or trust changes. Physical HTTPS testing and all forwarding gates remain open. ₹0 spent.

## Stage 3A-R3 · 2026-12-31

[Offline adaptive media](docs/reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) promotes the tested quality model into a pure browser-independent controller, adds synthetic codec round trips and compares fixed and adaptive traffic. No media grant, network experiment or Stage 3B clearance.

The [hybrid lab](docs/engineering/OFFLINE_BROWSER_MATRIX.md) runs the same generated page in installed Chrome and macOS WebKit. Apple mobile devices are available for owner testing. Physical browser, low-end Android and independent egress qualification remain open.

## Stage 3A-R2 · 2026-12-31

[Media qualification decision](docs/architecture/decisions/ADR-0012-media-qualification.md) compares maintained SFUs, independent enforcement and kernel scheduling. Prioritize offline codec traces and control timing. No network media clearance or production gate changes. Documentation and calculations only.

## Stage 3A-R1 · 2026-12-31

[Authority and burst remediation](docs/reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md) tested independent expiry across controller isolation, process suspension and earlier endpoint limits. Per-room dispatch freed two database checkouts at the cost of longer waits. Test fixtures only. NO-GO for SFU packets and Stage 3B until a mandatory last-send guard, independent observation and control headroom qualify.

## Stage 3A · 2026-12-30

[Isolated media preflight](docs/reports/STAGE_03_A_MEDIA_PREFLIGHT.md) exercised synthetic control sessions, membership and expiry. The owner authorized only a ₹0 isolated experiment despite open Stage 2 gates. A simultaneous eight-caller burst missed its queue deadline. Staggered calls drained. The final-egress safety gate blocked media before worker startup. No candidate adopted, no Stage 3B or public release clearance.

## Stage 2.5F · 2026-12-30

[Independent Stage 2 audit](docs/reports/STAGE_02_5F_ENGINEERING_AUDIT.md) reproduced and fixed stale ownership blocking launch and transfer. Migrations 0018–0019 passed in isolation. Route-owned body limits, snapshot validation and suspended guest removal were exercised. All 178 automated tests passed. Public release remains blocked. Any isolated Stage 3A experiment requires separate approval and the documented prerequisites.

## Stage 2.5E · 2026-12-29

[Scheduling, templates and secure invitations](docs/reports/STAGE_02_5E_SCHEDULING.md) passed isolated migration 0017, 176 automated tests and a two-context Chrome run with local QR decoding, offline recovery and a real scheduled start. No development database changes or email delivery. Hosted durability, recipient delivery, time-zone interoperability and retention enforcement remain open.

## Stage 2.5D-3 · 2026-12-28

[In-room session continuity](docs/reports/STAGE_02_5D_3_SESSION_CONTINUITY.md) separates explicit idle rotation from five-minute room password proof. Isolated migration 0016, 167 automated tests and Chrome transfer and breakout workflows passed. The 40-minute clock was simulated. Physical sleep, elapsed-time operation and cross-process revocation remain open.

## Stage 2.5D-2B · 2026-12-28

[Local breakout rooms](docs/reports/STAGE_02_5D_2B_BREAKOUT_ROOMS.md) reuse root admission, revisions and watches. Isolated migration 0015, restricted roles, concurrent moves, rollback, handoff, 100-seat accounting and two synthetic group workflows passed. Production confidentiality, cross-process recovery, physical-device coverage and media isolation remain open. Development data was left unchanged.

## Stage 2.5D-2A and 2.5D-2A-R · 2026-12-28

[Service boundaries](docs/business/COMMERCIAL_ARCHITECTURE.md), [capacity accounting](docs/business/UNIT_ECONOMICS.md) and [validation methods](docs/business/CUSTOMER_VALIDATION.md) are documented proposals. The release requirement remains 100 real participants including the host in a 40-minute meeting. A 50-person pilot is proposed only. Remote desktop viewing and control are permanently excluded. No product code or infrastructure changed.

## Stage 2.5D-1 · 2026-12-27

[Atomic host transfer](docs/reports/STAGE_02_5D_1_HOST_TRANSFER.md) adds a private offer and explicit acceptance to existing meeting controls. Migration 0014 moves one live owner under lock, rotates room authority and fences old requests. Verified with isolated synthetic accounts. Shared revocation delivery, longer session continuity and production verification remain open.

## Stage 2.5C-2 · 2026-12-23

[Passkeys](docs/reports/STAGE_02_5C_2_PASSKEYS.md) add discoverable sign-in and authenticated credential management to the isolated localhost trial. Migrations 0012 and 0013 bind ceremonies to the existing issuer and preserve password-only delegation. Production RP ownership, recovery operations, cross-browser and physical authenticator qualification remain open.

## Stage 2.5C-1 · 2026-12-23

[External authentication foundation](docs/reports/STAGE_02_5C_1_EXTERNAL_AUTHENTICATION.md) adds synthetic Google and GitHub sign-in for existing explicit bindings, Google linking with fresh proof, password-confirmed unlink, and migration 0011. Verified 66 unit, 2 integration and 63 PostgreSQL tests plus isolated Chrome. Developer data untouched. Real providers, GitHub linking and production assurance remain gated. Passkeys are outside this stage.

## Stage 2.5B · 2026-12-23

[Password recovery and account lifecycle](docs/reports/STAGE_02_5B_ACCOUNT_RECOVERY_AND_LIFECYCLE.md) adds isolated reset, authenticated deletion, 24-hour signup expiry and restore reconciliation in migration 0010. Verified 62 unit, 2 integration and 57 PostgreSQL tests plus Chrome smoke tests. Development data was left untouched. Real delivery, distributed abuse limits, scheduled purge and independent backup protection remain open.

## Stage 2.5A · 2026-12-23

[Offline email verification](docs/reports/STAGE_02_5A_EMAIL_VERIFICATION.md) extends the existing issuer with migration 0009 and a protected settings flow. One concurrent confirmation succeeds and invalidates earlier passwords, sessions and dependent devices. Tested 60 unit, 2 integration and 50 PostgreSQL cases plus isolated Chrome. Production delivery, recovery and public identity assurance remain open.

## Stage 2.4-R1 · 2026-12-22

Refined [audio, worker and transfer estimates](docs/infrastructure/MEDIA_CAPACITY.md), [client modes](docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md), [control load](docs/architecture/MEDIA_ARCHITECTURE.md) and [independent cutoff experiments](docs/architecture/decisions/ADR-0010-media-authority.md). The [validation plan](docs/engineering/MEDIA_VALIDATION.md) separates low-cost trials from release evidence and measures actual occupancy within the fixed lifetime. Estimates remain hypothetical. No implementation, spending or gate closure.

## Stage 2.4 · 2026-12-22

[Media architecture](docs/architecture/MEDIA_ARCHITECTURE.md) and [adaptive client policy](docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md) are specifications. The [capacity worksheet](docs/infrastructure/MEDIA_CAPACITY.md) uses planning assumptions. Candidate selection depends on proving independent cutoff, protected mode, cost and [measured service quality](docs/engineering/MEDIA_VALIDATION.md). The [remaining Stage 2 gates and risks](docs/roadmap/IMPLEMENTATION_ROADMAP.md) stay open. No application or infrastructure changes.

Validation at `a81c32c` used the unchanged frozen dependencies. `pnpm check` passed 58 unit and two integration tests plus type, lint, format and build checks. A separate per-endpoint calculation matched all 18 scenarios and six weighted scores. Internal Markdown links and diagram references were checked structurally. No SFU, relay, physical media or load test ran.

## Stage 2.3C · 2026-12-22

[Local device preview](docs/reports/STAGE_02_3C_DEVICE_PREVIEW.md) adds independent camera and microphone checks, an input meter and a speaker test before entry. Admission continues even during a permission prompt. The synthetic Chrome and PostgreSQL checks passed. Physical-device checks and meeting media delivery remain open.

## Stage 2.3B · 2026-12-22

[Guest admission and moderation](docs/reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) adds room-bound guest sessions, a live waiting room, control connections, bulk and individual moderation, lock, recovery and consent-based verified co-host delegation. Migration 0008 extends the existing transactional admission protocol. Real media, public service and production identity verification remain out of scope.

## Stage 2.3A · 2026-12-22

[Instant meetings and invitations](docs/reports/STAGE_02_3A_MEETING_FOUNDATION.md) adds the meeting homepage, restricted one-room hosting, verified-owner checks, link and code sharing, pending account requests, cancellation and closure. Migration 0007 reuses the session and admission boundaries. Approval, guest attendance and media remain outside this stage.

## Stage 2.2C-2 · 2026-12-19

[Authentication and settings design](docs/reports/STAGE_02_2C_2_DESIGN_SYSTEM.md) builds on `a52767e` with shared controls, local password feedback, responsive artwork and expandable session times. The [design system](docs/design/DESIGN_SYSTEM.md) documents the tokens and interaction rules. Local checks passed with 41 unit, two loopback and 28 isolated PostgreSQL tests. Chrome evidence awaits human visual review. Authentication, session lifetime and database policies are unchanged.

## Stage 2.2C-1R · 2026-12-19

[Resource review](docs/reports/STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md) replaces the blanket disk reserve with operation budgets, measures allocation, bounds development updates and defers diagnostics and settings JavaScript. Migration 0006 and restricted grants verified on isolated PostgreSQL and development. On-disk `pnpm check`, the database suite, Chrome flows and audit passed locally. [Adaptive client plans](docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md) still require physical-device and infrastructure trials.

## Stage 2.2C-1 · 2026-12-19

From `11a2f6f`, [account security](docs/reports/STAGE_02_2C_1_ACCOUNT_SECURITY.md) adds browser session management, password changes with atomic sign-out and bounded manual session cleanup. Email verification and production transport remain open. The isolated PostgreSQL and Chrome checks passed. The initial storage blocker was resolved in 2.2C-1R.

## Stage 2.2B · 2026-12-18

Started from `9903ea4`. [Local account authentication](docs/reports/STAGE_02_2B_AUTHENTICATION.md) adds PostgreSQL registration, Argon2id sign-in, session restoration and logout under a restricted issuer. Chrome exercised the UI against the test cluster. Email ownership remains unverified. Production transport, recovery and provider integration remain gated.

## Stage 2.2A · 2026-12-18

Started from `109a386`. The [session foundation](docs/reports/STAGE_02_2A_SESSION_FOUNDATION.md) binds registered room devices to live account sessions and verifies revocation under contention. Local validation passed. Better Auth remains proposed. No authentication endpoint, provider or additional dependency was added.

## Stage 2.1 · 2026-12-18

Verified the human Stage 2.0 commit `b75c63f`. Implemented an isolated PostgreSQL 18.7 trial with restricted roles, reviewed SQL, real admission races, revocation, restart and logical restore. See the [evidence and remaining risks](docs/reports/STAGE_02_1_DATABASE_FOUNDATION.md) and [local commands](docs/engineering/DATABASE_DEVELOPMENT.md). Human review and hosted CI pending. Authentication, public traffic and provider enforcement remain outside this stage.

## Stage 2.0 · 2026-12-18

Verified the human Stage 1.1 commit `82ba097`. Added backend-only meeting policy, denial tests and an [identity and storage review](docs/reports/STAGE_02_0_IDENTITY_FOUNDATION.md). PostgreSQL, parameterized pg and a later Better Auth evaluation are recommendations pending maintainer review. The runnable surface remains local diagnostics. No database, authentication or meeting service exists. Stage 2.1 requires separate authorization.

## Stage 1.1 · 2026-12-18

Reviewed the human Stage 1 commit `4bdb462`. Reproduced a frozen install with an empty store. Added frontend module replacement, scoped API restarts and stricter host, origin and regression checks. Verified Chrome reflow, recovery, content updates, shutdown and production isolation. See [review evidence](docs/reports/STAGE_01_FOUNDATION.md). Hosted CI remains unverified. The maintainer subsequently committed Stage 1.1 as `82ba097`.

## Stage 1 · 2026-12-18

Implemented the strict pnpm workspace, loopback diagnostics, health API, shared contracts, checks and CI workflow on the human commit `fb48b7f`. Local verification passed with Node 26.15.1 and pnpm 11.29.1. See the [report](docs/reports/STAGE_01_FOUNDATION.md) for results and limitations. Hosted CI is unverified. The maintainer subsequently committed Stage 1 as `4bdb462`.

Stage 2 requires separate authorization. No provider, product license or public release has been selected.

## Stage 0.1 · 2026-12-18

The human initialized the canonical Desktop checkout on `main` and configured `origin` for `niraj2908/together_meet`. The repository blocker is resolved. At review, all 32 foundation files awaited the first manual commit. See the [audit](docs/reports/STAGE_00_AUDIT.md) for evidence and remaining risks.

[Stage 1](docs/roadmap/IMPLEMENTATION_ROADMAP.md) awaits explicit authorization. Provider, license and tooling choices remain open. No application or benchmark exists.

## Stage 0 · 2026-12-18

Documented requirements, proposed decisions, threats, environment and quota estimates. The initial inventory found no local worktree.
