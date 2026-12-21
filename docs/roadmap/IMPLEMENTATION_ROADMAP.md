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
| 2 · remaining gates | Complete mailbox verification, recovery, organization identity, guests, scheduling, templates, targeted and scheduled invitations, moderator approval, admission and breakout isolation. Demonstrate denial and revocation across R1, R2 and I1 before advancing |
| 3 | Cross-network SFU pilot, controls and reconnection. Compare real audio, relay and cost data |
| 4 | Consent, sharing, recording and encryption review. Prove isolation and deletion |
| 5 | Multilingual V1 and local effects. Publish per-task evidence and fallbacks before V1 |
| 6 | Full browser IDE and collaboration. Gate execution separately on sandbox review |
| 7 | Recruitment and specialized modes. Prove panel separation across rounds |
| 8 | Required Together Assist. Independent review before desktop control and local stop tests before rollout |
| 9 | Release qualification across modes. Validate 100 simultaneous real participants including the host for 40 minutes, accessibility, incident drills and hard spending controls |

Review the [matrix](../product/FEATURE_MATRIX.md) at each gate. Do not represent a partial pilot as full product readiness.
