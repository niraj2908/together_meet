# Data classification and lifecycle

Proposed defaults require review before persistence. Never collect content for diagnostics.

| Class | Examples and authorized readers | Default handling and deletion |
| --- | --- | --- |
| Public | Approved product documentation | Review before publication and retain revision history |
| Operational | Coarse health counters for operators | Aggregate without names or raw IPs and expire after a proposed seven days |
| Sensitive metadata | Membership, schedule, device sessions and consent receipts for scoped services | Minimize identifiers, expire live state at room end and set explicit schedule and receipt TTLs before persistence |
| Restricted content | Media, chat, files, transcripts, bookmarks and code for current authorized audience | Memory by default. Saved items require declared purpose, audience and expiry. Delete derivatives and search indexes too |
| Recruitment restricted | Resumes, notes, panel chat and reports for assigned reviewers | Separate records and configurable round retention. Block saving without expiry. No candidate access to panel data |
| Secrets | Session tokens, invitation material, signing and encryption keys | Restrict by service, avoid plaintext storage and logs, expire and rotate on compromise |

Encrypt backups with separately controlled keys, restrict restore access and set finite expiry before enabling backups. Maintain minimal deletion markers through the restore window. Replay them before serving restored data and verify sample removals. Track exceptions with purpose, owner and end date.

## Retention gates

Discard raw gesture frames, landmarks and intermediate speech buffers after local processing. Clear ephemeral runner files, terminal history and Assist input buffers at termination, including crash recovery. Exclude these from telemetry and backups. Treat provider IP logs, crash reports and support traces as sensitive metadata. Document each processor's location, readers, expiry and deletion evidence before use. Block persistence when any required retention setting is missing.

Test deletion across primary storage, replicas, caches, exports under service control and processor copies. Track failed deletions with minimal identifiers, retry and escalate overdue requests. Never report completion while required copies remain pending. Explain that the service cannot erase recipient-controlled downloads.

## Stage 2.0 proposed record register

Read with the [relationship diagram](../architecture/IDENTITY_MODEL.md). Each record has its scoped key and only the fields needed below. Readers see the minimum projection. All writes are validated by the indicated service, including user-initiated changes. No raw row, identifier, free text or secret in application logs. Use aggregate counters or the dedicated event below. These windows are proposed upper bounds pending human and processor review.

**Backup policy.** Live records are excluded from logical exports and recovery datasets. If physical snapshots or WAL can contain them, isolate those copies, encrypt separately, cap lifetime at seven days and invalidate all live authority before recovery. Durable records may enter the same seven-day encrypted rotation. Public policy history may remain versioned. Restrict recovery to designated operators. Keep keyed deletion markers separately through the last restorable copy and verify removal before enabling reads. A provider unable to meet these bounds is ineligible without a new review.

| Record and minimum purpose fields | Class and backup | Readers | Writers | Expiry and erasure |
| --- | --- | --- | --- | --- |
| Account · verified contact if needed, state, security epoch for access | Sensitive, durable | Owner, identity service | Identity service | Unverified signup 24 h. Verified until closure. Disable immediately, erase on deletion |
| Authentication identity · account, issuer and subject or credential ID, reviewed verifier or public key, verification state | Secrets, durable | Identity service only, owner sees linked methods | Identity service | Revoke and erase on unlink or account closure. Delete challenges on use or after 15 min |
| Email challenge · purpose, address, binding and code digests, account epoch, deadlines, counters and delivery state | Secret, live, excluded from recovery | Issuer only, owner sees status | Issuer under account lock, bounded cleanup | Single use or replacement. Reject at 15 min or earlier invalidation. Purge due rows with [session maintenance](../engineering/DATABASE_DEVELOPMENT.md). No code in logs, URLs or client storage |
| Password recovery · account, address, epoch, selector and proof digests, deadlines and counters | Secret, live, excluded from backups | Issuer only | Issuer and restricted cleanup | Discard proof on reset, replacement, exhaustion or identity change. Deny at 15 minutes, purge due rows in bounded batches. No raw code in logs, URLs or browser storage |
| Restore protection · account UUID, minimum safe epoch or deletion marker, retirement and retry deadlines | Sensitive, kept independently from identity archives | Restricted identity functions and recovery operator | Epoch and deletion triggers, migration maintenance | Seven-day restore window. Retain a stripped account reference while room integrity requires it. Retry hourly when maintenance runs. No email, verifier or bearer data |
| Guest identity · room, unverified label for one visit | Sensitive, live | Guest and room service, approved roster projection | Guest service | Remove label at exit. Delete binding on session expiry or closure, retaining only a scoped block if removed |
| Anonymous host · room, session binding, creation time for limited ownership | Sensitive, live | Creator and room service | Creation service | Revoke on exit, session loss or closure. Purge after cutoff |
| Device session · principal, digest, epoch, last activity, absolute expiry, optional label for device management | Secrets, live | Session service, owner sees management view | Session service | [Idle and absolute limits](SESSION_SECURITY.md). Invalidate on logout, purge digest immediately and retire cutoff references after delivery |
| Meeting · owner, schedule, start window, deadline, mode, lock and revision | Sensitive, schedule durable and live state excluded | Owner and room service, participants see necessary status | Room service | Erase at cancellation or close after cutoff. Propose scheduling at most 90 days ahead, review longer needs |
| Invitation · room, digest, optional target, uses, expiry, status for request gating | Secrets, live | Invitation service, issuer sees status | Invitation service | Purge on revocation, exhaustion, expiry or closure. Invalidate related holds first |
| Participant · root principal, roster alias and trust badge for deduplication | Sensitive, live | Room service, scoped roster projection | Room service | Clear attendance at exit after grace and safe release. Keep only removal key if needed |
| Membership and seat · participant, room, role, revision, state, hold expiry | Sensitive, live | Room service, member and moderators within scope | Admission service | Release by [lifecycle](../architecture/MEETING_LIFECYCLE.md). Delete after safe release or room teardown. Never reuse a retired revision |
| Connection · membership, session, lease and revision for routing | Sensitive, live | Connection service only | Connection service | Drop routing map on disconnect or expiry. Keep only necessary cutoff handle until fenced |
| Role · name, scope and policy version for eligibility | Public definition, versioned | Policy consumers | Reviewed policy release | Retire superseded rules immediately. Assignments expire with membership |
| Permission · action name, resource type and policy version | Public definition, versioned | Policy consumers | Reviewed policy release | Retire with policy. Delete individual grants on revocation or scope expiry |
| Consent · pseudonym, purpose, audience revision, processor, decision and time | Sensitive, live | Subject and consent service, processor sees only current eligibility | Consent service on subject instruction | Invalidate immediately on change, delete after processing ends by room close. No saved derivative without separately approved receipt expiry |
| Removal · root-scoped keyed principal reference, cutoff revision and expiry | Sensitive, live | Admission and revocation services | Moderation service | Keep denial through closure, then erase after outstanding grants are fenced |
| Security audit event · coarse time, action, result, short-lived actor and resource pseudonyms | Sensitive, durable | Restricted incident reviewer | Security event service | Delete after seven days, rotate linkage keys. No general attendance stream or raw request metadata |
| Retry and cutoff work · scoped key digest, operation result or destination handle, revision and expiry | Sensitive, live | Owning service and delivery worker | Transaction owner and worker | Retire retries with meeting, erase delivery handles on acknowledgment or proven lease cutoff |
| Abuse counters · rotating keyed network bucket, count and window | Sensitive, live | Limiter only | Limiter only | Discard raw network address after request. Erase counters and keys by window end, at most one hour |
| Recruitment artifact · assigned round, candidate, author, audience, encrypted payload and expiry | Recruitment restricted, durable only by approval | Assigned reviewers, candidate only for explicitly shared non-panel items | Separate recruitment service | Require explicit round retention before save. Delete on withdrawal where applicable, earlier authorized deletion or configured expiry |

Stop access immediately at expiry. Target primary and replica purge within 24 hours of the deletion trigger, with a retry alert before breach. If cutoff cannot be verified, block access, isolate minimal pending handles and escalate under the [incident procedure](THREAT_MODEL.md). Do not silently retain failed work. Revoke owned rooms or complete an authorized transfer before deleting a principal.

**Content boundary.** No central archive of raw microphone, camera, display, gesture frames or private transcripts. Use transient endpoint buffers. Keep personal search, bookmarks and explicit exports local by default, restricted to authorized intervals. Separate recording, transcription, external AI per task and provider, and assistant grants. On withdrawal pause immediately, cancel queued work, revoke access, delete controlled derivatives and indexes and track processor deletion. A new audience suspends processing pending fresh consent. Explain the limits of withdrawal for user-controlled copies. See [privacy model](PRIVACY_MODEL.md).
