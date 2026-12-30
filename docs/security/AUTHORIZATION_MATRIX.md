# Authorization matrix

Stage 2.0 design. Default deny. The [backend policy](../../apps/api/src/domain/meeting-policy.ts) implements the connected meeting role check for moderation, end, delegation, self-publishing and chat. It denies every other action, including all specialist permissions below. The table describes the complete proposed checks for future services.

[Local moderation](../reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) restricts start, invitation management and end to the current owner. Both hosts and accepted co-hosts can admit, reject, lock and remove ordinary attendees. Only verified hosts can invite a verified, connected registered attendee to co-host. Both require fresh local password proof through sign-in or [in-room confirmation](SESSION_SECURITY.md). Only the target can accept, and only the registered host can demote. Anonymous owners cannot delegate. Waiting guests and accounts see only their own request. Co-hosts cannot initiate transfer, manage invitations, end the meeting or control media. Only a named co-host may [accept or decline ownership](SESSION_SECURITY.md) after both parties pass the local password checks.

[Offline verification](SESSION_SECURITY.md) grants no role. The isolated trial reuses the verified-account creation check only after fresh login. A session sponsoring restricted hosting loses its grant at confirmation. An independent anonymous session or guest remains a separate principal. Ordinary local accounts still use restricted creation.

[External sign-in](SESSION_SECURITY.md) issues a new account session without a device, role or admission grant. Creation still depends on the existing local verified identity. A federated caller cannot offer or accept co-host delegation. Require local password sign-in for that proof. Linked identity management requires the current password. Unlink ends sessions and dependent grants without moving ownership.

[Passkey sign-in](SESSION_SECURITY.md) follows the same room separation. A passkey session cannot offer or accept co-host delegation and cannot be selected as a delegation target. Require fresh local password sign-in. Losing a credential or removing it never transfers ownership. Explicit removal revokes dependent sessions and room grants.

## How to decide

1. Resolve the principal from a live server session. Ignore client-supplied roles, subject IDs, counts and approval flags. Authorize the resource in its organization, meeting, room and applicable round, document or device scope. Verify current versions and deadlines. Deny unknown, malformed, removed, revoked, cross-room and stale requests. Recheck on delivery, reconnect and before commit. A hidden button enforces nothing.
2. For ordinary room actions require active meeting and connected membership plus the allowed role and mode. A row below lists **all eligible actors**. Omission denies. Apply target restrictions and additional grants even to a host. Deny conflicts override allows. Reauthenticate for high-impact actions. Revoke sockets, media and cached views on changes.
3. Creation, join requests, historical records, scoped workspace work outside meetings and local emergency stops have their own checks. A waiting or requested guest may only inspect or withdraw their own request. Approval permits only bounded redemption. Removed participants have no meeting rights, including reconnect and history. Never block a local stop or privacy withdrawal on server availability.

**Member** means connected registered host, anonymous host, co-host, registered participant or guest participant. **Moderator** means either host or a co-host. Only a verified registered participant can be promoted. Anonymous hosts cannot schedule, delegate, access recruitment, run code, link repositories or control devices.

| Action | Eligible actor | Further conditions |
| --- | --- | --- |
| Create meeting | Verified account or restricted anonymous creator | Quota and abuse checks. Anonymous creation binds one instant room |
| Schedule, inspect, reschedule, cancel, launch or reuse templates | Verified account, own resources only | Fresh server checks of session, ownership, time and mutation revision. Launch binds the session. Pending bookings confer no live authority |
| Issue targeted invitation | Verified registered owner | Pending booking or current bound host device. Requires verified recipient at redemption. No guest, short code or general link alongside it |
| Join meeting | Owner at start, otherwise eligible account or guest | Request only through [invitation checks](SESSION_SECURITY.md). Enforce [admission and limits](../architecture/MEETING_LIFECYCLE.md) before entry |
| Admit participant | Moderator | Host present, current waiting request, open room and valid invitation. Reserve capacity atomically before redemption |
| Reject participant | Moderator | Pending request in same room. Retire hold if any |
| Remove participant | Moderator | Ordinary member or applicant only. Host must demote a co-host first. No self-removal as a substitute for transfer |
| Promote co-host | Registered host | Fresh proof, connected verified target, acceptance and revision check |
| Transfer host ownership | Registered host | Dual proof and atomic reassignment to accepting co-host |
| Lock or unlock meeting | Moderator | Serialize with admission. Unlock requires present owner |
| End meeting | Either host | Explicit confirmation. System deadlines independently enforced |
| Create, rename, distribute, assign, recall or close breakouts | Current verified registered host only | Parent active, authorized, present and no pending handoff. While locked only recall or closure is available. Restricted owners cannot create groups |
| Enter or return | Connected ordinary participant or guest acting on self | Current assignment and matching revisions. No guest delegation, admission, content permission or new seat through a group |
| Read breakout state | Owner overview or attendee's own scope | Owner sees the management roster. Pending assignees see only self and destination. Entered attendees see their group. Co-hosts stay in main, can moderate its roster and waiting room, and cannot remove hidden group members |
| Publish camera | Member | Own device, local gesture and permission, mode and track grant |
| Publish microphone | Member | Same checks, own microphone only. Moderator can stop publication or request unmute |
| Share screen | Member | Own display picker, explicit audio choice and share grant. No OS input permission |
| Send chat | Member | Channel audience, mode, rate and encryption checks. Exclude panel channels |
| Upload files | Verified member with file grant | Quarantine, type, size, expiry, scanner and authorized delivery gates |
| Request recording | Verified member | Visible proposal only. No activation |
| Start recording | Named verified recorder | Local only, current affirmative grants from everyone affected for this recording |
| Request transcription | Member | Disclose task, language, recipients and location. Require separate approvals before processing |
| Start external AI processing | Named verified operator with task grant | All affected participants opt in to provider, purpose and interval. Block in protected rooms where incompatible |
| Access transcript history | Authorized reader of source intervals | Check current artifact rights and consent before local search or export. No implicit organizer or administrator access |
| Read interview notes | Assigned verified panel member | Round, candidate, note visibility and reviewer scope. Private notes require authorship. Candidate conflict denies even with another role |
| Write candidate evaluations | Assigned verified evaluator | Open round, assigned rubric and candidate. Never self-evaluate. Audit revisions |
| Access collaborative editor | Workspace collaborator | Explicit document ACL with separate read and write grants. Candidate may receive assessment-only scope |
| Execute isolated code | Verified collaborator with execution grant | Reviewed disposable sandbox, job limits and scoped inputs. Never grant runner room, panel, repository or host credentials |
| Request remote assistance | Verified member identifying intended helper or owner | Request only. Both devices must authenticate. View requires separate owner approval |
| Grant remote control | Attending device owner on the target device | Fresh local confirmation of helper, surface, actions and expiry after view approval. Independent review required first |
| Revoke remote control | Device owner locally, controller relinquishing, or safety interlock | Stop locally at once. Disconnect, lock, lost heartbeat or indicator, OS denial and expiry terminate authority |

## Independent resources

- An interview candidate is never eligible for panel records for their own application, even as organizer, panel member in another round or organization administrator. Enforce in the recruitment service and database, including subscriptions, caches, exports and derived indexes. A panel member who joins a meeting also needs ordinary admission. An organization administrator manages organization settings and assignments within delegated scope, with no implicit access to private content or self-assignment of a reviewer grant.
- Meeting membership cannot grant editor access, execute a job or authorize repository actions. A developer collaborator needs explicit per-document scope, a separate execution capability and a separately approved repository action. No ambient authority flows into a preview, terminal or runner.
- A remote assistance controller receives only the attended pair's short-lived approved input scope. A host cannot consent for a device owner. No unattended restart. Apply [Together Assist safeguards](SECURITY_REQUIREMENTS.md) even when both people are meeting administrators.
- A webinar can narrow publishing to presenters. A breakout or mode change requires renewed resource checks. Permission to request processing never satisfies [consent](PRIVACY_MODEL.md). Do not let a participant activate another person's capture through signaling.

**Acceptance.** Exercise every row with the allowed actor and a denied neighbor. Swap rooms, organization, target device, round and audience. Remove a member mid-action, replay a stale version and inspect every downstream channel for zero unauthorized delivery. Current tests only exercise meeting policy and its refusal to infer specialist grants.
