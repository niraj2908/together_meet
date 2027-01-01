# Together Meet

A multilingual meeting space for everyday calls, collaborative coding and interviews.

Together Meet is a planned multilingual, browser-first communication platform. A family call, a bilingual class and a coding interview should share the same reliable audio while exposing different tools and permissions.

## Status

[Stage 3A-R6](docs/reports/STAGE_03_A_R6_FORWARDING_QUALIFICATION.md) provides an offline forwarding test harness. A two-person WebRTC trial remains blocked on enforceable worker and relay deadlines, independent observation and control capacity.

[Stage 3A-R5](docs/reports/STAGE_03_A_R5_ADAPTIVE_CODECS.md) compares synthetic batch and paced codec runs, measures timestamp coverage and recommends local configurations within explicit resource limits. Actual media transport remains disabled.

[Stage 3A-R4 · device lab](docs/engineering/OFFLINE_BROWSER_MATRIX.md) adds optional isolated HTTPS for synthetic checks. `pnpm lab:https` binds only to Mac loopback by default. Physical access requires separate owner approval, one named interface, one device and temporary device trust. No application routes or network media.

[Stage 3A-R3](docs/reports/STAGE_03_A_R3_OFFLINE_ADAPTIVE_MEDIA.md) exercises directional quality limits, synthetic WebCodecs round trips and offline network models. The lab is separate from the application. Meetings still carry no media. Generate the portable synthetic lab with `pnpm lab:offline` and follow the [browser and device checklist](docs/engineering/OFFLINE_BROWSER_MATRIX.md).

[Stage 3A-R2 decision](docs/architecture/decisions/ADR-0012-media-qualification.md) keeps development offline while forwarding and relay expiry remain unproven. No SFU has been selected for integration.

[Stage 3A-R1](docs/reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md) measured isolated loopback counter expiry and repeated the simultaneous control burst. The SFU forwarding gate remains closed.

[Stage 3A](docs/reports/STAGE_03_A_MEDIA_PREFLIGHT.md) stopped before media transmission. The reviewed candidate lacks a demonstrated independent forwarding cutoff. Meetings remain control-only. Device preview stays local and optional.

The [Stage 2.5F audit](docs/reports/STAGE_02_5F_ENGINEERING_AUDIT.md) covers the local control plane. Before using it, [migrate and verify through 0019](docs/engineering/DATABASE_DEVELOPMENT.md). Expired rooms no longer block eligible scheduled starts or co-host handoffs after reconciliation. Public release and media remain gated.

[Stage 2.5E](docs/reports/STAGE_02_5E_SCHEDULING.md) adds **Meeting planner** for verified accounts. Schedule a local meeting, reuse a template or share a link as a local QR code. Targeted links work only for the selected verified account. No email is sent. Use **Check status** at the scheduled time to start. New local accounts remain unverified. The [isolated planner test](docs/engineering/TESTING_STRATEGY.md) uses synthetic verified identities.

[Stage 2.5D-3](docs/reports/STAGE_02_5D_3_SESSION_CONTINUITY.md) adds **Stay signed in** when the account idle limit would interrupt a meeting. **Confirm password** in Meeting details refreshes eligibility for co-host or ownership changes. Both actions keep the current seat and group. Guests and restricted hosts still need their separate **Stay in meeting** check. Apply [migration 0016](docs/engineering/DATABASE_DEVELOPMENT.md) before using the updated API.

[Stage 2.5D-2B](docs/reports/STAGE_02_5D_2B_BREAKOUT_ROOMS.md) adds local breakout rooms. A verified host can create groups, assign attendees individually or distribute the unassigned attendees, then close one or all rooms. Attendees choose **Enter room** or **Return to main room**. The shared main roster is visible before assignment and after return. Use non-sensitive names. Only the host has an assignment overview. Try the [isolated Chrome workflow](docs/engineering/TESTING_STRATEGY.md) with synthetic verified identities. Audio and video remain unavailable.

[Stage 2.5D-2A-R](docs/business/PRODUCT_STRATEGY.md) documents product scope, [access principles](docs/business/BUSINESS_MODEL.md), [resource cost methodology](docs/business/UNIT_ECONOMICS.md), [workspace boundaries](docs/business/COMMERCIAL_ARCHITECTURE.md) and [usability checks](docs/business/CUSTOMER_VALIDATION.md). These are engineering proposals. No hosted service or billing integration is available.

[Stage 2.5D-1](docs/reports/STAGE_02_5D_1_HOST_TRANSFER.md) adds **Transfer ownership** beside an eligible co-host in an active, unlocked room. Both members need verified accounts and local password proof less than five minutes old. The recipient can accept or decline. Only acceptance makes the former host a participant who can leave without ending the meeting. Ordinary unverified accounts remain restricted. Use the [isolated trial](docs/engineering/TESTING_STRATEGY.md) to exercise both roles.

[Stage 2.5C-2](docs/reports/STAGE_02_5C_2_PASSKEYS.md) adds passkeys to the [isolated browser trial](docs/engineering/TESTING_STRATEGY.md). A verified synthetic account can add passkeys in **Account security**, sign in without an email or password and remove a lost credential. Keep the password for management and fallback. Ordinary `127.0.0.1` development never prompts for a passkey.

[Stage 2.5C-1](docs/reports/STAGE_02_5C_1_EXTERNAL_AUTHENTICATION.md) adds **Google and GitHub sign-in** and **Account security → Linked identities**. Providers remain disabled during normal use. The isolated harness exercises both sign-ins with synthetic identities and Google linking with proof of recent authentication. GitHub linking remains unavailable. Password replacement removes linked sign-ins.

[Stage 2.5B](docs/reports/STAGE_02_5B_ACCOUNT_RECOVERY_AND_LIFECYCLE.md) adds **Forgot password** and **Account security → Delete account**. Recovery works only for verified synthetic accounts in isolated tests. Local development sends no email. Unverified signups expire after 24 hours. Deletion requires the current password and ends all sessions. Review the [migration and retention instructions](docs/engineering/DATABASE_DEVELOPMENT.md) before updating an existing database.

[Stage 2.5A](docs/reports/STAGE_02_5A_EMAIL_VERIFICATION.md) adds **Account security → Verify email**. Normal local use explains why delivery is unavailable. Only the [isolated test harness](docs/engineering/TESTING_STRATEGY.md) exercises offline codes, mandatory password replacement and sign-out everywhere. It sends no mail and proves no real mailbox ownership.

Together Meet runs local accounts, instant lobbies, invitation links and moderated guest or account admission alongside diagnostics and a health API. An optional local preview checks devices. Meeting media transmission, encryption and AI remain planned. There is no public service or measured capacity. The initial target is 100 simultaneous real participants including the host for 40 minutes. Adaptive video may reach 1080p on capable connections. Audio comes first.

[Stage 2.4](docs/architecture/MEDIA_ARCHITECTURE.md) specifies the proposed media path, [candidate trade-offs](docs/architecture/decisions/ADR-0009-media-pilot.md), [capacity estimates](docs/infrastructure/MEDIA_CAPACITY.md) and [release tests](docs/engineering/MEDIA_VALIDATION.md). [Stage 2.4-R1](docs/architecture/ADAPTIVE_CLIENT_ARCHITECTURE.md) defines voice and video modes, constrained listening and conditions for safe degradation. No SFU or relay has been chosen or deployed.

[Stage 2.0](docs/reports/STAGE_02_0_IDENTITY_FOUNDATION.md) adds backend policy tests for meeting limits, admission, roles and reconnection. Run them with `pnpm test`. The [identity model](docs/architecture/IDENTITY_MODEL.md), [meeting lifecycle](docs/architecture/MEETING_LIFECYCLE.md), [authorization matrix](docs/security/AUTHORIZATION_MATRIX.md) and [session design](docs/security/SESSION_SECURITY.md) describe future enforcement. No database, provider setup or credentials are needed.

[Stage 2.1](docs/reports/STAGE_02_1_DATABASE_FOUNDATION.md) adds a separate [local PostgreSQL trial](docs/engineering/DATABASE_DEVELOPMENT.md). Independent database clients compete for seat 100 using synthetic identities. The trial has no meeting routes and measures no media capacity. Ordinary diagnostics still run with both databases stopped.

[Stage 2.2A](docs/reports/STAGE_02_2A_SESSION_FOUNDATION.md) adds an internal account session store and verifies rotation, expiry and revocation against isolated PostgreSQL. [Stage 2.2B](docs/reports/STAGE_02_2B_AUTHENTICATION.md) uses this store for password sign-in. Email ownership is unverified and accounts confer no meeting access.

## Run locally

Select **Node.js 26.15.1** and **pnpm 11.29.1** in your shell using an existing version manager or the [isolated setup instructions](docs/engineering/DEVELOPMENT_WORKFLOW.md). The pins live in [.nvmrc](.nvmrc) and [package.json](package.json). A fresh checkout needs registry access for the first install. No pre-existing project cache, credentials, containers or paid services are required.

```sh
node -v
pnpm -v
node tools/resources.ts install
pnpm install --frozen-lockfile
pnpm check
pnpm dev
```

Open [sign in](http://127.0.0.1:5173/) or [sign up](http://127.0.0.1:5173/signup). Use disposable local credentials on a trusted machine only. Loopback HTTP cookies are shared across ports. For account and meeting operations, first follow [database setup](docs/engineering/DATABASE_DEVELOPMENT.md) through `pnpm db:verify dev` including migration 0008. On later starts run `pnpm db:up dev` before `pnpm dev` and `pnpm db:down dev` after stopping the app. Diagnostics work with PostgreSQL offline.

[Local meetings](docs/reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) work across separate browser profiles on the same machine. Choose **New meeting** or **Host without an account**, then start within ten minutes. Local signups are unverified and use restricted hosting. Copy the link or code when generated. Replace older registered-only invitations to enable guests. Open the link and choose **Join as guest** or sign in and request entry. Use the waiting room to admit or reject, manage participants, lock or end. Keep the host page open. A minute without host contact can end a meeting. Meeting audio and video are unavailable.

Choose **Check camera and mic** before starting or requesting entry, or while waiting. Both inputs start off. Turn on either independently, select a device, check the picture or input meter, or play a quiet test tone. **Done** stops the [local preview](docs/reports/STAGE_02_3C_DEVICE_PREVIEW.md). You can enter with both off. Approval proceeds automatically even if a permission prompt is still open.

After signing in, choose [Account security](http://127.0.0.1:5173/security) to see active browser sessions, sign out individual sessions, sign out others or end every session. Confirm these actions with your current password. Changing your password requires signing in again on every browser. See the [review report](docs/reports/STAGE_02_2C_1_ACCOUNT_SECURITY.md).

The [design system](docs/design/DESIGN_SYSTEM.md) covers light and dark themes, password guidance and accessible account controls. On the security page, expand a session’s time summary to see exact local times. Refresh checks the server without extending the session. See the [visual review and performance measurements](docs/reports/STAGE_02_2C_2_DESIGN_SYSTEM.md).

Open [the diagnostics page](http://127.0.0.1:5173/diagnostics). Refresh checks local API readiness and detects browser interfaces without activating devices. API presence alone cannot verify media support. Web code and styles update without navigating away. React state can reset. API and shared contract TypeScript changes restart the listener automatically. Stop with Ctrl+C.

Run `pnpm test` for unit and boundary checks, `pnpm test:integration` for loopback checks and `pnpm build` for production output. `pnpm check` runs all three plus type checking, linting and format verification.

Use `pnpm resources:report` for checkout allocation and `pnpm resources:check browser` before browser trials. See the [operation budgets](docs/engineering/RESOURCE_STRATEGY.md), [client targets](docs/engineering/PERFORMANCE_BUDGETS.md) and [local verification results](docs/reports/STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md).

If the port is busy, use `API_PORT=5174 pnpm dev` in a POSIX shell and open the printed URL. If installation rejects the engine, verify both versions above before retrying. Restart after configuration changes or a failed startup. HTML shell edits may require a browser reload.

See the [Stage 1 report](docs/reports/STAGE_01_FOUNDATION.md) for test, browser, resource and audit evidence.

## Product direction

General meetings and personal conversations share a foundation with developer meetings, pair programming, technical and HR interviews, classrooms, webinars, standups and presentations. Plans include guest invitations, a responsive PWA, local captions, a full collaborative browser IDE and private panel records. Remote desktop viewing and control are permanently excluded. [Screen sharing](docs/roadmap/IMPLEMENTATION_ROADMAP.md) remains a separate planned capability with no remote input authority.

The plan allows restricted anonymous hosting and labels guest identities as unverified. Transcription and translation start locally, with Hindi, English and mixed Hinglish speech among the evaluation priorities. External AI and recording each require explicit consent. End-to-end encryption is a release requirement for protected media.

Initial development has a zero additional spend limit. Public hosting at the target capacity remains unproven.

## Engineering guide

Start with the [scope](docs/product/PRODUCT_REQUIREMENTS.md), [feature matrix](docs/product/FEATURE_MATRIX.md), [journeys](docs/product/USER_JOURNEYS.md) and [acceptance gates](docs/product/ACCEPTANCE_CRITERIA.md). Review [design](docs/design/DESIGN_PRINCIPLES.md) and [accessibility](docs/design/ACCESSIBILITY.md).

A proposed modular backend authorizes rooms and a separate WebRTC selective forwarding unit routes media. See the [architecture](docs/architecture/ARCHITECTURE.md), [candidate comparison](docs/architecture/TECHNOLOGY_EVALUATION.md), [decision records](docs/architecture/decisions/README.md), [threat model](docs/security/THREAT_MODEL.md) and [privacy model](docs/security/PRIVACY_MODEL.md).

Follow the [roadmap](docs/roadmap/IMPLEMENTATION_ROADMAP.md) from tooling through measured pilots. Each stage requires evidence, regression checks and a milestone README update. See [progress](PROGRESS.md), [audit](docs/reports/STAGE_00_AUDIT.md) and [cost model](docs/infrastructure/COST_ANALYSIS.md).

## Participation

Read [contribution guidance](CONTRIBUTING.md) before proposing changes. Follow [private security reporting guidance](SECURITY.md) for vulnerabilities. The maintainer has not selected a software license. No open-source grant is asserted.
