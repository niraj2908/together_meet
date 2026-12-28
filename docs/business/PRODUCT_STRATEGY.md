# Product scope and release evidence

Together Meet aims to support browser meetings across different languages, network conditions and devices. A participant should be able to join without installing an application, keep capture off and recover from an interruption without losing the meeting's privacy protections.

## What works locally

The [current implementation](../../README.md) supports local sign-in, invitations, guest requests, admission, moderation, host handoff and an optional device check. [Control presence](../architecture/decisions/ADR-0008-meeting-updates.md) establishes attendance only. The [device preview](../reports/STAGE_02_3C_DEVICE_PREVIEW.md) runs locally. Neither demonstrates a media call between browsers.

## What needs evidence

| User task | Engineering requirement | Evidence needed before a release claim |
| --- | --- | --- |
| Join from a modest phone | Browser-first entry, accessible controls, explicit capture and an audio-first fallback | Physical-device trials on weak and asymmetric networks, interrupted joins and permission denials |
| Resume a meeting | Revalidate identity, room scope and current authority on reconnect | Demonstrate expiry, removal and transfer during a partition without extending the deadline |
| Understand a multilingual conversation | Local processing by default, explicit consent, readable scripts and manual alternatives | Test each task and locale independently, including English, Hindi, Hinglish and code-switching under the [language policy](../product/PRODUCT_REQUIREMENTS.md) |
| Work together | Separate meeting, editor, repository and execution grants | Prove document isolation, bounded code execution, revocation and cleanup before enabling the full browser IDE |
| Participate in a class or interview | Restrict breakout, assignment and panel records to authorized participants | Verify the [journeys](../product/USER_JOURNEYS.md) against cross-room access, consent withdrawal and deletion |

**Capacity requirement.** Qualify 100 simultaneous real participants including the host within the immutable 40-minute meeting window. A 50-person exercise is a proposed pilot only. State actual overlap separately from elapsed room time. Neither a smaller pilot nor synthetic seat tests satisfy the [acceptance gates](../product/ACCEPTANCE_CRITERIA.md).

**Permanent exclusion.** Remote desktop viewing and control are outside the product. Earlier T1 references are historical. Participant-selected screen sharing remains a separate planned capability with explicit capture and no remote input authority.

See the [roadmap](../roadmap/IMPLEMENTATION_ROADMAP.md) for sequencing and the [validation protocol](CUSTOMER_VALIDATION.md) for reporting results.
