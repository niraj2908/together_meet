# Meeting lifecycle and admission

Stage 2.0 sets a **100-person ceiling including the host** and a **40-minute maximum**. These are policy limits. Capacity at release still requires [real participants](../product/ACCEPTANCE_CRITERIA.md). All shorter windows below are proposed defaults for review. Use integer UTC milliseconds from a trusted server. At equality every deadline has elapsed.

## Meeting

```mermaid
stateDiagram-v2
    [*] --> Scheduled : scheduled creation
    [*] --> Created : instant creation
    Scheduled --> Waiting : lobby opens
    Created --> Waiting : lobby opens
    Scheduled --> Expired : cancel or no start
    Created --> Expired : cancel or no start
    Waiting --> Expired : cancel or no start
    Waiting --> Active : owner starts
    Active --> Ending : end or abandonment
    Active --> Expired : hard deadline
    Ending --> Ended : finalize
    Expired --> [*]
    Ended --> [*]
```

- An instant room must start within 10 minutes of creation. A scheduled lobby opens 10 minutes before schedule and must start strictly before schedule plus 15 minutes. Allow scheduled start from the scheduled instant. Until start, attendees can wait with no seat or content access. Open the lobby first even for an immediate start. Cancellation invalidates invites and pending requests. In [local scheduling](decisions/ADR-0011-scheduling.md), reschedule only before lobby opening. Revoke all prior shares on a move. The first observation materializes Waiting. A scheduled start requires the current revision, owner session and no other live root. Refresh the plan after a conflict. No watch or page load starts a meeting.
- Only the current owner can start. Atomically admit the host, reserve seat one, write the start once and derive the immutable deadline as start plus 2,400,000 ms. Keep this deadline on every child room, reconnect, retry, restart, handoff and ownership change. Reject direct writes and later starts. Return remaining time to clients for display. Never extend, pause or silently create a replacement room.
- **Locked** is an independent boolean on an active room. Lock and unlock require a current moderator and a revision check. Lock blocks new requests, approvals, unconsumed reservations, new companion devices and handoffs. Cancel unconsumed approvals to waiting and release their holds. Existing admitted members may continue or reconnect on their previously authorized device within grace. Unlock restores no approval. A parent lock also gates breakouts.
- When the host's last authorized connection drops, preserve the seat for 60 seconds. The clock continues. Freeze new approvals and privileged delegation while the owner is absent. A co-host can still protect the room by locking or removing an ordinary participant. No automatic takeover. Reconnect with the same live session and revision before grace ends. Otherwise enter Ending. An intentional owner exit requires a completed transfer first or ends the room. See [transfer](../security/SESSION_SECURITY.md).
- Ending immediately denies all new activity and initiates cutoff. Finalize to Ended after teardown is recorded. At the hard deadline an active room becomes Expired even if the worker is late. Ending already denies grants and still requires cutoff by deadline. Both terminal paths retry cleanup independently. Deny an invalid clock, rollback beyond the last trusted observation or uncertain state. Use independent maximum-lifetime timers downstream.

## Continuing a live session

Only a connected account device gets its own renewal and password cutoffs in the existing watch. Use server time. Offer **Stay signed in** in the last five minutes of a movable idle window that ends before the room. A session already aged at entry may need a second confirmation. Waiting, passive traffic, suspend and reconnect never slide the account idle window. Keep the original absolute, signup, temporary host, guest, contact and room limits.

After [rotation](../security/SESSION_SECURITY.md), the same member retains ownership, seat and assignment. Invalidate pending delegation involving that member. Reconcile from an authorized snapshot before enabling actions. If delivery was interrupted, read current state with the cookie the browser actually has. Require sign-in if it no longer resolves. Never replay a password or recover a device from the room reference.

## Local breakouts

Root admission and one connected control session precede assignment. Children share the original deadline and 100-person cap. A participant keeps one seat through every transition.

| Event | Result under the root lock |
| --- | --- |
| Assign or reassign | Remove previous roster access immediately, clear pending co-host invitation and show only self and the new destination until explicit entry |
| Distribute unassigned | Take connected ordinary attendees at execution time, order by room-local alias and cycle through open slots. Leave existing assignments untouched. Only the new batch is balanced |
| Enter | Check current assignment, revisions, live parent and owner presence. Expose only entered peers in this group |
| Return, recall or close | Clear assignment and restore the shared main roster. An attendee can return during a lock or temporary owner absence |
| Lock | Clear pending placements, block new assignments and entry. Keep existing group membership through permitted reconnects. Unlock restores nothing |
| Loss of contact | Reconnecting members see no roster until authorized recovery within root grace. Departure, revocation, removal or expiry clears access |
| Ownership transfer | Pause organizer edits while an offer is pending. Keep group membership unchanged. Only the committed new owner receives the overview |

The [control commands](../../packages/contracts/src/control.ts) use the existing device and root lock order. The authenticated root read validates and sweeps first. An edit checks the room and actor revisions, plus target revision for individual moves. Owner edits advance the owner revision. Entry, return and assignment advance affected participant revisions. This makes exact retries stale. After an ambiguous write read current state with the [existing watch](decisions/ADR-0008-meeting-updates.md) before acting again.

## Participant in a room

```mermaid
stateDiagram-v2
    [*] --> Requested : explicit request
    Requested --> Waiting : invitation and identity valid
    Requested --> Rejected : ineligible
    Waiting --> Rejected : refused or invitation invalid
    Waiting --> Left : withdrawal or timeout
    Waiting --> Approved : moderator reserves
    Approved --> Waiting : hold expires or lock
    Approved --> Rejected : invitation invalid
    Approved --> Admitted : redeem once
    [*] --> Admitted : owner start only
    Admitted --> Connected : authorized connection
    Admitted --> Left : attach timeout
    Connected --> Reconnecting : last device interrupted
    Reconnecting --> Connected : resume within grace
    Reconnecting --> Left : grace elapsed
    Connected --> Left : voluntary exit
    Requested --> Removed : block
    Waiting --> Removed : block
    Approved --> Removed : block
    Admitted --> Removed : block
    Connected --> Removed : block
    Reconnecting --> Removed : block
    Removed --> [*]
    Rejected --> [*]
    Left --> [*]
```

The diagram shows normal paths and explicit blocks. Additionally allow withdrawal or room shutdown from any nonterminal state to Left. Deny every other edge. Keep the current state until a transaction commits. Repeated delivery of the same operation returns its recorded outcome subject to current authority. A fresh request after Left or Rejected uses a new revision and must pass eligibility again. Removed is terminal for that principal throughout the meeting. If the starting host never attaches, transition the meeting to Ending at the attach timeout.

| State or event | Seat and access rule |
| --- | --- |
| Requested or Waiting | Zero. Applicant can inspect or withdraw their own request. Deduplicate on subject and room. Cancel idle requests after 5 minutes or earlier invalidation |
| Approved | One reservation for 30 seconds at most, capped by invitation and room expiry. No media. Recheck lock, invitation, session, target, authority revision, removal and deadline at redemption. Retire invalid holds |
| Admitted | Convert hold without another increment. One seat. Require first authorized connection within 15 seconds and before deadline. A credential alone cannot prove connection |
| Connected or Reconnecting | One seat across devices. Last disconnect starts a single 60-second grace bounded by deadline. Failed retries never refresh grace. Revalidate session, device, room, revocation and budget before resuming |
| Companion or handoff | Confirm on an existing device with fresh proof and bind the target device. Companion defaults to receive-only. Keep one publisher per source. Reserve transport overlap separately or refuse. Transfer atomically retires old authority. Cancel before commit leaves original intact |
| Rejected, Removed or Left | Zero usable rights. Release unused holds. Fence old versions immediately and block replacement traffic until prior media is verifiably cut off or its enforced lease has expired. Conservatively count draining seats and transport against capacity until then |

## Proposed PostgreSQL operation for the last seat

Stage 2.1 implements the active-room subset in the [transaction protocol](TRANSACTION_PROTOCOL.md) and [schema](DATABASE_SCHEMA.md). Fixture creation pre-binds the host. With no media to drain, terminal transitions can finalize directly. Admission, attach, grace, waiting expiry and capacity run on database time. Scheduling, companion handoff, external cutoff, distributed quotas and independent transport leases remain design requirements.

[Ownership transfer](TRANSACTION_PROTOCOL.md) leaves the meeting Active. In an unlocked room, only the current verified host may offer to one eligible accepted co-host. The host can cancel and the named co-host may decline. A lock, room version change, loss of either connection or changed proof invalidates the offer. A new offer needs fresh authority. On acceptance the outgoing host becomes a connected participant who can leave independently. Preserve the room deadline, existing participants and valid room invitations. Only the new host can replace or revoke those invitations or end the meeting.

[Stage 2.3A](../reports/STAGE_02_3A_MEETING_FOUNDATION.md) creates and opens an instant lobby in one transaction. The unseated owner starts once through the authenticated control page. Its device occupies seat one immediately. [Short watches](decisions/ADR-0008-meeting-updates.md) replace the visible-page timer. An explicit disconnect signals absence. Otherwise 20 seconds without authorized control contact marks a participant reconnecting. Host absence freezes admission and delegation and clears outstanding approvals. Only protective locking and removal remain for co-hosts. Same-device recovery must precede the earlier cutoff, including 60 seconds from the last good contact. An unattended owner room closes on the next observation at or beyond that bound. No automatic transfer or deadline change. A frozen browser or long sleep can still lose access.

A request validates and enters Waiting atomically. Rejection, withdrawal and expiry retire unresolved membership to Left. A general invitation supports 100 new requests and a targeted one supports one, independent of seats. An eligible approval holds one seat for at most 30 seconds. Return an unused hold to the original five-minute queue window only while still eligible. Redemption converts it to Admitted and gives at most 15 seconds for first contact, bounded by earlier cutoffs. Only a separate successful connection command establishes attendance. Lock cancels unused approvals. Unlock grants nothing. Removal preserves a tombstone. No media connectivity is implied.

Use [Read Committed](https://www.postgresql.org/docs/18/transaction-iso.html) on one primary and one checked-out client. All writers, including lock, invite revocation, cleanup, retries and breakout moves, must share the protocol. Revoke direct mutation privileges outside that path.

1. Validate shape and authenticate before opening the transaction. Acquire any shared quota rows, account and device rows, root meeting rows, child room rows, invitations, then participant and hold rows in that order. Sort keys within each class. Use [FOR UPDATE](https://www.postgresql.org/docs/18/explicit-locking.html) on the existing root meeting before examining seats. A missing parent denies. Avoid locking a count or relying on absence of a row. Global logout can invalidate an account epoch first and queue dependent cutoffs without taking locks in reverse.
2. **After acquiring locks**, use new statements for current reads and [clock_timestamp()](https://www.postgresql.org/docs/18/functions-datetime.html) for elapsed time. A transaction-start timestamp or a count taken before waiting can be stale. Revalidate all prerequisites including host presence, moderator permission, device epochs, room and audience revisions, lock, invitation digest and restrictions, removal markers and start/deadline. Never read from a stale replica.
3. Bind idempotency to actor, operation, room, request key and canonical input digest. Enforce unique scope and key. Reject changed input. Return the same committed result for a valid retry without reissuing credentials or extending a hold. Reject stale success after revocation or expiry. Independently deduplicate the same principal with a different key. Expire operation records with the meeting.
4. Retire elapsed reservations and finalize safe releases. Count distinct live root seats including reservations, grace and draining holds in a subsequent statement. At 100 return `capacity_full` to the authorized caller. Above 100 freeze issuance and investigate. Otherwise write one unique seat, its expiry, approval revision, quota reservation, operation outcome and minimal delivery event together. Enforce [uniqueness](IDENTITY_MODEL.md) and check affected rows. Recheck time before committing. Never perform provider I/O under the lock. Recheck on grant issuance after commit.
5. With 99 valid holds or occupants, two distinct eligible requests and no other changes, the first lock holder commits seat 100. The second reads that committed seat and receives `capacity_full`. On rollback the second may take the seat. A conditional counter update below 100 can also serialize, but requires exactly-once decrements and reconciliation on every expiry. Prefer a seat ledger first. Unique membership alone cannot bound distinct people.
6. On [40001 or 40P01](https://www.postgresql.org/docs/18/errcodes-appendix.html), roll back and retry the entire transaction up to two times with bounded jitter and the same key. Recheck time and authority. Bound lock waits. Exhaustion or unknown state returns retryable unavailability. Resolve an ambiguous commit by key on the primary before retrying. Never map a timeout to a confirmed full room.

## Failure and acceptance

On restart rebuild deadlines, live holds, device epochs and removal blocks from authoritative state. Reconcile orphan transports and replay committed revocations idempotently by revision before reopening. During database or provider loss deny new grants, stop sensitive processing and require independent transport cutoff. No silent provider switch. A restore must never reactivate old sessions.

The [pure module](../../apps/api/src/domain/meeting-policy.ts) checks edges, time, aggregate capacity, core roles, invitation status, room binding and retained-seat grace on supplied snapshots. It cannot prove freshness, who controls a device, actual people, reservation cleanup, SQL serialization, retries, media cutoff or spending limits.

**Stage 2.1 acceptance proposal.** Use independent real PostgreSQL clients and a barrier, both lock orders and repeated runs. Assert one success and one capacity denial from 99, exactly 100 distinct committed seats, no leaked holds after rollback, and no increase on retries or duplicate devices. Race lock, revocation, removal and deadline against redemption. Block a transaction across expiry and verify it fails. Crash after commit before delivery and prove replay, cutoff bookkeeping and unique membership after restart. Test lease cleanup, restricted roles, pooled context reset, rollback, restore and deletion markers. Report failed runs, lock waits and actual SQL. Provider enforcement and real media load require later pilots.
