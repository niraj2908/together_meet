# Admission on one PostgreSQL primary

The [repository](../../apps/api/src/database/meetings.ts) accepts closed server commands. Stage 2.2A requires a current handle for a registered actor. The database takes a shared account lock, rereads the session, resolves exactly one explicitly bound room device and derives its epoch. Mixing handle and device fields is denied. The original device path remains restricted to synthetic guest and anonymous principals.

Session mutations serialize on the account before locking session rows. Revocation locks affected devices by room and ID, then room roots by ID, advances device epochs and runs the same sweep. Renewal and revocation recheck after waiting. Logout already in flight against a previously valid handle follows the same device through rotation. Later stale replays cannot resolve it. No automatic admission follows creation or renewal.

```mermaid
sequenceDiagram
    participant A as Moderator request A
    participant B as Moderator request B
    participant P as PostgreSQL primary
    A->>P: Begin, verify environment, share device, lock room
    B->>P: Begin, verify environment, share device, wait on room
    A->>P: Fresh reads, clock, sweep, validate, count 99
    A->>P: Update member and record operation
    alt Grant still valid
        A->>P: Commit with deferred deadline check
        P-->>A: Reserved
        B->>P: Lock acquired, fresh reads and time, count 100
        P-->>B: capacity_full after commit
    else A rolls back
        P-->>A: No grant
        B->>P: Lock acquired, revalidate, count 99 and reserve
        P-->>B: Reserved after commit
    end
```

## Serialization contract

1. One checkout, one [Read Committed](https://www.postgresql.org/docs/18/transaction-iso.html) transaction, one command. Validate the installation marker and runtime identity. Acquire the actor device with `FOR SHARE` or `FOR UPDATE` for self-revocation, then the root room with [FOR UPDATE](https://www.postgresql.org/docs/18/explicit-locking.html). Maintenance takes all room devices ordered by UUID first. Every state writer holds the root through commit. Only the device writer takes its exclusive device lock. Other session reads after the root cannot race a committed mutation. No external work under locks.
2. Use fresh statements in the volatile function after any wait. Sample [clock_timestamp](https://www.postgresql.org/docs/18/functions-datetime.html), floored to milliseconds. Deny clock regression before start or the persisted observation. Check session expiry and epoch. Update the observation, expire idle waiting requests at five minutes, sweep elapsed holds and revoked dependencies, and finalize rooms at deadline or owner loss. Synthetic rooms have no transports to drain. Equality expires. Revalidate room, removal blocks, subject, primary device, role and current revision.
3. For approval require connected moderator and host, unlocked room, eligible waiting member, targeted live invite and primary session. Check prior operations. Count approved, admitted, connected and reconnecting rows using the unique room and person key. Above 100 abort. At 100 return `capacity_full`. Otherwise update one member and insert the operation atomically. The root lock prevents concurrent additions between count and update. There is no shared admission counter or global admission lock.
4. Hold for at most 30 seconds bounded by meeting, invitation and both session expiries. Redemption consumes the approval and caps first attach at 15 seconds and the earlier hold deadline. Connection clears the ticket and advances revision. Disconnect retains a seat for up to 60 seconds capped by session and meeting. Resume requires the same authorized primary. Lock cancels approvals, blocks new companions and permits retained-seat resume. A companion check creates no seat. Removal writes the block, version and invalidation together.
5. Recheck time before the function returns. A [deferred constraint trigger](https://www.postgresql.org/docs/18/sql-createtrigger.html) checks new grants again during commit, including the previous attach or grace limit. A crossed deadline aborts with `TM001`. An existing valid retry returns the original expiry. No check can freeze time during WAL flush or delivery. A future issuer must check current authority and expiry again after commit. Never use a result as a reusable bearer credential.

## Host transfer

[0014](../../apps/api/migrations/0014_host_transfer.sql) uses the existing control transaction. Discovery by public room and target alias or offer ID is tentative. Lock both accounts in UUID order, then their identities, password rows, sessions and room devices in stable order per table, then the room. Reread the root and both [authority bindings](../security/SESSION_SECURITY.md) with fresh database time. A competing create also needs the account lock. Transfer never takes the creation quota lock after the accounts.

One pending row and a room version increment serialize offers. An identical live retry returns current state. Responses require that exact offer, room version and acting membership revision. Acceptance clears obsolete co-host offers and unconnected grants from the two rotating devices. Approved applicants return to the original queue deadline and admitted applicants without a first connection lose the stale grant. Advance both device epochs and membership revisions. Demote before promoting to satisfy `single_host`, then change the root owner, owner quota anchor, creation key, contact and room version. The deferred `current_host` FK requires the matching owner at commit. Other transactions see either complete state.

Recheck the two contact windows before return. The deferred transfer check also rejects expiry at commit. Old requests fail after the version change. A lost response requires an authorized snapshot. Only committed commands wake watches. Never replay acceptance automatically.

## Recovery and responses

Successful reservations bind actor, room, action and key to a digest of device, epoch, subject, invite and expected subject revision in a fixed JSON array. A changed payload conflicts. A new key from the same issuer for a current approval aliases the original ticket. A later revision, expired ticket or revoked authority cannot revive it. A refused request creates no approval record. Independent decisions can change after a later capacity release.

The [pool](../../apps/api/src/database/pool.ts) rolls back errors and retries the entire command at most twice on definitive `40001` or `40P01` aborts with 5–30 ms then 10–60 ms jitter. Timeouts and availability failures never imply a full room. An uncertain commit returns `commit_unknown`. No automatic replay. For reservation recovery submit the identical command and key on the primary. Under the lock the operation lookup precedes any allocation. Return the original still-valid hold, deny stale authority or apply once if the earlier attempt left no record. Reconcile other commands from trusted state before further action.

The [tests](../../tests/database/trial.test.ts) compare policy boundaries and observe blocking PIDs before releasing a real transaction. They do not model traffic, failover, clock synchronization or provider enforcement. Future writers must extend the [global lock order](MEETING_LIFECYCLE.md) for shared quotas, accounts, child rooms and draining transports before enabling them.
