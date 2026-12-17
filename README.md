# Together Meet

A multilingual meeting space for everyday calls, collaborative coding and interviews.

Together Meet is a planned multilingual, browser-first communication platform. A family call, a bilingual class and a coding interview should share the same reliable audio while exposing different tools and permissions.

## Status

Stage 0 covers requirements, research and engineering policy. No application, downloadable client, deployed service or measured capacity exists. The initial target is 100 simultaneous real participants including the host for 40 minutes. Adaptive video may reach 1080p on capable connections. Audio comes first.

## Product direction

General meetings and personal conversations share a foundation with developer meetings, pair programming, technical and HR interviews, classrooms, webinars, standups and presentations. Plans include guest invitations, a responsive PWA, local captions, a full collaborative browser IDE, private panel records and Together Assist for attended technical assistance.

The plan allows restricted anonymous hosting and labels guest identities as unverified. Transcription and translation start locally, with Hindi, English and mixed Hinglish speech among the evaluation priorities. External AI and recording each require explicit consent. End-to-end encryption is a release requirement for protected media.

Initial development has a zero additional spend limit. Public hosting at the target capacity remains unproven.

## Engineering guide

Start with the [scope](docs/product/PRODUCT_REQUIREMENTS.md), [feature matrix](docs/product/FEATURE_MATRIX.md), [journeys](docs/product/USER_JOURNEYS.md) and [acceptance gates](docs/product/ACCEPTANCE_CRITERIA.md). Review [design](docs/design/DESIGN_PRINCIPLES.md) and [accessibility](docs/design/ACCESSIBILITY.md).

A proposed modular backend authorizes rooms and a separate WebRTC selective forwarding unit routes media. See the [architecture](docs/architecture/ARCHITECTURE.md), [candidate comparison](docs/architecture/TECHNOLOGY_EVALUATION.md), [decision records](docs/architecture/decisions/README.md), [threat model](docs/security/THREAT_MODEL.md) and [privacy model](docs/security/PRIVACY_MODEL.md).

Follow the [roadmap](docs/roadmap/IMPLEMENTATION_ROADMAP.md) from tooling through measured pilots. Each stage requires evidence, regression checks and a milestone README update. See [progress](PROGRESS.md), [audit](docs/reports/STAGE_00_AUDIT.md) and [cost model](docs/infrastructure/COST_ANALYSIS.md).

## Participation

Read [contribution guidance](CONTRIBUTING.md) before proposing changes. Follow [private security reporting guidance](SECURITY.md) for vulnerabilities. The maintainer has not selected a software license. No open-source grant is asserted.
