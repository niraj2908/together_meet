# Validating usability and reliability

This is a proposed engineering protocol. It defines evidence a reviewer can reproduce. No field results or participant endorsements are claimed.

## Test paths

Have a recruiter create an interview, issue one targeted link and cancel a pending request by cancelling the booking. Have an educator reuse a template, issue a general link and rotate its short code. Check whether users distinguish local copying from email delivery, correctly identify daylight-saving ambiguities and recover after interruption. Track organizer actions, time and failures without addresses or links. [Automated timings](../reports/STAGE_02_5E_SCHEDULING.md) establish reproducibility only. Human effort and demand remain unmeasured.

Use isolated synthetic identities, invented tasks and disposable rooms for engineering checks. Never use personal credentials, private repositories or real applicant records. Any research with people needs separate authorization, informed participation, an accessible alternative and a way to withdraw.

| Exercise | Observe | Failure condition |
| --- | --- | --- |
| Guest entry with capture off | Keyboard and screen-reader navigation, narrow reflow, denial recovery and admission state | Permission prompt without intent, blocked safe entry or private data in the waiting view |
| Control recovery | Interrupted request, background tab, reconnect, role change and logout across independent sessions | Stale authority, duplicate seat, unexpected ownership or changed deadline |
| Weak-network media, when available | Time to intelligible audio, gaps, reconnect, video adaptation and data use | Unauthorized fallback, missed cutoff or breach of predeclared [media thresholds](../engineering/MEDIA_VALIDATION.md) |
| Accessible collaboration, when available | Manual alternatives, mixed scripts, keyboard operation, role separation and deletion | Inaccessible consent, leaked task or panel records, or processing after withdrawal |

For a controlled comparison, hold task, network profile and device class constant. Alternate task order. Declare the time limit, success definition, exclusions and stop conditions before testing. Report incomplete tasks and timeouts alongside completion times. A faster median among survivors can conceal worse completion.

## Minimal measurement contract

- **Entry success** divides successful authorized connections by eligible attempts. Separate policy denials from infrastructure failures. Report retries and unique operations separately using short-lived scoped keys.
- **Reliability** reports join and reconnect distributions, sample size, failed attempts and deadline breaches. Keep control, first audio and first video distinct. Use the [performance budgets](../engineering/PERFORMANCE_BUDGETS.md) and the [physical-device evidence gates](../engineering/MEDIA_VALIDATION.md).
- **Task completion** uses the declared task outcome over all started tasks. An admission event, an open socket and a completed conversation measure different things. Collect optional usability feedback separately from account permissions or evaluations.
- **Privacy failures** stop a trial immediately. Verify revoked credentials, removed participants and cross-workspace requests cannot retrieve protected data.

Capture only coarse authorized aggregates. Exclude content, code, credentials, invitation material, emails, raw URLs, IP histories, device fingerprints and participant-level timelines. Do not identify returning guests across rooms. Suppress small or linkable groups. Apply the [data retention gates](../security/DATA_CLASSIFICATION.md) and omit measurements without an approved purpose and deletion path.

Record build, supported environment, workload, measurement window, denominator, failures, limitations and whether devices and networks were physical or simulated. Keep the [product release contract](PRODUCT_STRATEGY.md) separate from exploratory observations.
