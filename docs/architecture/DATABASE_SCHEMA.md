# PostgreSQL admission schema

Stage 2.1 exercises a narrow slice of the [identity model](IDENTITY_MODEL.md) on a single primary. Only the test operator creates already-started rooms and synthetic principals. [Migration 0007](../../apps/api/migrations/0007_instant_meetings.sql) adds instant rooms through the local runtime. Only the separate account tables hold email and password verifier data. No meeting names, network identifiers or content are needed. UUIDs here are internal references. Public locators are separate from device credentials.

```mermaid
erDiagram
    ACCOUNT o|--o{ MEMBER : identifies
    ACCOUNT ||--o{ ACCOUNT_SESSION : authenticates
    ACCOUNT ||--o| EMAIL_IDENTITY : identifies
    EMAIL_IDENTITY ||--o{ BLUEPRINT : owns
    ACCOUNT_SESSION ||--o{ PLAN_RECEIPT : deduplicates
    EMAIL_IDENTITY ||--o| EMAIL_CHALLENGE : challenges
    EMAIL_IDENTITY ||--o{ RECOVERY_CHALLENGE : "live and staged"
    ACCOUNT o|--o| ACCOUNT_FENCE : "survives deletion"
    EMAIL_IDENTITY ||--o| PASSWORD_CREDENTIAL : protects
    PASSWORD_CREDENTIAL ||--o{ EXTERNAL_IDENTITY : "requires fallback"
    EMAIL_IDENTITY o|--o{ EXTERNAL_ATTEMPT : "links only"
    ACCOUNT_SESSION o|--o{ DEVICE : authorizes
    ROOM ||--o| HOST_TRANSFER : pending
    ROOM ||--o| CREATION_FENCE : deduplicates
    ROOM ||--|{ MEMBER : contains
    MEMBER ||--o| ROOM : owns
    ROOM ||--o{ INVITE : scopes
    INVITE o|--o| MEMBER : targets
    MEMBER ||--|{ DEVICE : binds
    DEVICE ||--o{ MEMBER : approves
    ROOM ||--o{ REMOVAL : retains
    ROOM ||--o{ OPERATION : deduplicates
    ROOM ||--o{ INVALIDATION : fences
    ROOM {
        uuid id PK
        uuid host FK
        bigint started
        bigint deadline
        boolean locked
    }
    MEMBER {
        uuid room PK,FK
        uuid person PK
        uuid account FK
        uuid device FK
        int revision
        bigint until_ms
    }
    DEVICE {
        uuid room PK,FK
        uuid id PK
        uuid person FK
        int epoch
    }
```

## Invariants and access paths

| Relation | Enforced shape and query |
| --- | --- |
| `tm.account` | Durable UUID reference and monotonically advanced account session epoch. Removing an account requires resolving its room references first |
| `tm.account_session` | [Migration 0004](../../apps/api/migrations/0004_sessions.sql) adds one UUID per device session, owning account FK, epoch, unique digest and three millisecond timestamps. An account index supports global invalidation. Each registered room device references a session, unique within that room. The binding checks ownership and caps the device lease at the earlier session deadline. Renewal never prolongs room grants. [0006](../../apps/api/migrations/0006_account_security.sql) adds a unique random management reference separate from the internal ID and an expiry index over rows with live digests |
| `tm.email_identity` | [Migration 0005](../../apps/api/migrations/0005_password_accounts.sql) reserves a unique canonical email before inserting the account in the same transaction. A deferred account FK prevents orphans. One address per account with creation time and a false verification default |
| `tm.email_challenge` | [0009](../../apps/api/migrations/0009_email_verification.sql) adds one ephemeral row per account, a unique non-null digest when live and an ordered deadline index for cleanup. The canonical address and account generation bind the challenge. The session digest fences rotation. Password changes, address replacement and account deletion clear proof. Address changes clear both assurance flags |
| `tm.recovery_challenge` | [0010](../../apps/api/migrations/0010_account_lifecycle.sql) permits one staged and one delivered attempt per identity. Unique selector and proof digests, fixed reset purpose, bounded counters and an expiry index. Account and address changes invalidate pending delivery |
| `tm.account_fence` | UUID key independent of the account FK tree. Minimum safe epoch or a null epoch for deletion. Indexed retirement and pending reference retries support [offline reconciliation](../engineering/DATABASE_DEVELOPMENT.md). Partial indexes locate unverified signups by creation and remaining room memberships by account |
| `tm.external_identity` | [0011](../../apps/api/migrations/0011_external_identity.sql) enforces unique issuer and subject, one binding per issuer per account and a mandatory password fallback. Epoch or federation block changes invalidate older attempts by advancing `valid_after`. Account deletion cascades through the password row |
| `tm.external_attempt` | State digest primary key, browser digest, fixed issuer, database issue time, optional completion ticket digest. Linking adds the account, session digest and generation. Indexed for due cleanup and per-account cancellation. A committed claim excludes all other claimers, including after a crash |
| `tm.passkey_owner`, `tm.passkey` | [0012](../../apps/api/migrations/0012_passkeys.sql) binds a unique opaque handle to the password credential. Five unique slots per account, globally unique credential ID, independent management UUID, public COSE material, counter, backup flags, optional label and creation time. Cascade from owner on invalidation |
| `tm.passkey_attempt` | Challenge digest primary key, fixed RP and origin, purpose, issue time and browser digest. Enrollment adds actor and epoch. Login selects a credential reference and generation only at claim. A ticket digest marks consumption. Indexes cover the due sweep and enrollment invalidation. Never restore these tables |
| `tm.account_session.via_passkey` | [0013](../../apps/api/migrations/0013_passkey_assurance.sql) marks assertion issuance in the same transaction. Mutually exclusive with federation. Rotation retains the marker. Neither satisfies the password freshness check |
| `tm.password_credential` | One restricted verifier per email identity, keyed by account. Profile, salt and verifier length checks, change timestamp. Deleting the account cascades to the address and credential. No plaintext or meeting references |
| `tm.room` | Primary key is the serialization point. Generated deadline equals immutable start plus 2,400,000 integer UTC milliseconds. The trigger freezes start, gates owner changes on a matching live transfer and rejects a decreasing observation or a new state after termination. Lock is independent. A deferred composite key requires the matching host and role by commit |
| `tm.member` | One row per room and person combines the current membership, participant and one optional seat. Unique room and non-null account prevents duplicate registered subjects. Guests and anonymous hosts lack accounts. A partial unique index permits only one host of either kind per room. A role-bearing key supports the owner FK. Room-leading keys serve the small occupancy scan. Waiting rows require separate queue limits before public use |
| `tm.device` | Synthetic room-bound session, expiry, revision and pairing flag. Composite keys enforce member ownership and primary device binding, including the initial circular insert. The issuer references an existing room device. Epoch and authority checks run under locks. Pairing demonstrates eligibility only |
| `tm.invite` | Primary key for a room-local approval reference. Additional composite key prevents substituting another person's invite. The reference carries no public capability. Revocation cancels dependent unconnected seats. An established connection requires explicit removal or session revocation |
| `tm.operation` | Keyed by room, moderator, action and request. Holds the canonical SHA-256 digest and original ticket. A ticket only identifies a reservation. Redemption checks the session and current membership. Never export it |
| `tm.removal` and `tm.invalidation` | Room-scoped subject and fencing version survive guest removal. The invalidation key includes reason and version to deduplicate explicit cutoff intents. These rows are independent of deleted members. No delivery worker runs |
| `guard.identity` and `history.versions` | Operator-owned cluster identity and ordered checksum ledger. Recreate these from trusted local setup and reviewed files for disaster recovery |

Checks tie holds to states, issuer, ticket and expiry. [The protocol](TRANSACTION_PROTOCOL.md) enforces valid transitions, authorization, distinct seat count and time under the root lock. A privileged fixture writer could bypass those commands. Application credentials have no direct table access. Multiple devices share one subject. Detecting the same human with a brand-new guest identity remains unresolved.

## Instant rooms

[0007](../../apps/api/migrations/0007_instant_meetings.sql) retains the room root, membership, unique host, device fences, per-person invitation and waiting deadline. A nullable start represents an unstarted lobby. The transition trigger allows one start. A public reference, creation key, quota anchor, optional restricted grant digest, revision, control contact, host activity and closure time belong to the same room. Unique indexes cover the public reference, creator and request key, and one open room per creator.

- `tm.share` stores one unrevoked link per room with separate unique SHA-256 lookups, issue time, two expiry bounds and a capped use count. `tm.invite.source` binds an applicant’s grant to that room’s share. [0008](../../apps/api/migrations/0008_guest_moderation.sql) adds guest eligibility to new shares only. Existing invitations keep their original audience.
- `tm.request_receipt` binds session and operation key to locator digest, room, person and revision. Closure deletes receipts. A deferred trigger checks expiry before commit.
- `tm.lookup_failure` holds only a session UUID or guest browser pseudonym and database time for one bounded local network bucket. A join or maintenance evicts old samples. No room contents or client metadata enter these tables.

Control extends `tm.member` with a public UUID alias, original queue limit, last control contact, explicit absence, offer deadline and exit reason. Guest-only fields store a normalized label, grant and browser digests, start time, idempotency key and input digest. One live guest per browser anchor, one receipt per anchor/key and indexed device sessions support bounded recovery. Terminal transitions clear the label and replace the input digest. Keep the binding for terminal responses and removal denial until room purge. Use `pnpm db:clean-meetings dev` for bounded closure and deletion of eligible rooms after 12 hours from creation. Avoid legacy member retirement on public rooms.

[0014](../../apps/api/migrations/0014_host_transfer.sql) adds two room-keyed rows with cascading deletion. `tm.host_transfer` holds one random offer ID, request key, version, two scoped authority snapshots and a deadline. Room observation retires elapsed offers. The [handoff](TRANSACTION_PROTOCOL.md) moves `creator` with the live quota and preserves the original creator digest and retry key once in `tm.creation_fence`. Its unique pair rejects a late duplicate create even after several handoffs. Neither record grants login or survives the room purge.

## Breakout membership

[0015](../../apps/api/migrations/0015_breakouts.sql) stores only live children in `tm.breakout`. A root-scoped random UUID, unique slot 1–20 and unique normalized title identify each room. The composite foreign key from `tm.member(room,breakout)` prevents cross-meeting assignment. One nullable reference and `inside` encode main, pending or entered on the existing seat. Only connected or reconnecting guests and ordinary members can hold a reference. No separate admission, child clock or attendance log exists.

The partial assignment index supports group updates and cleanup. Moving or renaming advances membership revisions. State transitions clear invalid assignments. Closing detaches members in one update before deleting child rows. The foreign key also clears references on child deletion. Root closure and expiry retire groups under the parent lock, with the existing maintenance pass covering idle rooms. See [transition rules](MEETING_LIFECYCLE.md).

## Scheduled roots

[0018](../../apps/api/migrations/0018_launch_reconciliation.sql) reconciles an occupied owner slot on authorized launch. [0019](../../apps/api/migrations/0019_cohost_reconciliation.sql) checks the same slot on connected co-host contact. Both use the unique live-owner index, skip a busy second root and advance only its observation time. Normal expiry and invalidation triggers decide closure. A contended launch returns stale for a fresh status check. Handoff stays unavailable until a later contact observes closure. Neither refreshes a prior room’s host contact or extends a deadline.

[0017](../../apps/api/migrations/0017_planning.sql) extends the existing root with a UTC millisecond instant, zone and private title. A partial index orders upcoming roots by creator, instant and reference. The live uniqueness index covers instant rooms and launched schedules. The unbound owner device cannot exercise session authority. Launch binds the current device session, advances its epoch and allocates the host seat in one transaction.

`tm.blueprint` stores only owner, reference, version, title, wall time and zone. `tm.plan_receipt` fences writes per session and UUID until session cleanup. A duplicate returns `replayed`. Refresh to reconcile, then rotate if a returned secret was lost. `tm.share` has separate live uniqueness for general and per-recipient links. Code replacement tracks its own issuance time. [ADR-0011](decisions/ADR-0011-scheduling.md) records the bounds and recovery limitations.

## Meeting continuity

[0016](../../apps/api/migrations/0016_meeting_continuity.sql) adds one nullable millisecond timestamp, `tm.device.meeting_proof`. It carries the last local password confirmation for this binding only. Revocation or rebinding clears it. Expiry is evaluated on read and the row follows existing meeting cleanup and restore exclusions. No new lookup index, token history or background worker is needed. The session digest index and existing room/device keys locate the records.

## Data lifetime

Follow the [data register](../security/DATA_CLASSIFICATION.md). Accounts, email addresses and password verifiers are sensitive durable data. Session digests, management references, pseudonymous attendance and room key history are sensitive live state. `tm.sweep` releases expired seats. Touching the room observation also retires stale waiting requests. The migration owner can call `tm.retire` with a bound room UUID to sweep and physically remove terminal non-host members, dependent devices and unused invite references. Rollback restores them together. Never regenerate a removed person's binding from an old request.

Room deletion cascades to live children including tombstones. Only trusted maintenance may purge a whole room after final cutoff. The disposable trial rebuilds and excludes all live rows on recovery. A production scheduler, proof of downstream cutoff, automated purge within the 24-hour target, encrypted backups and independent deletion records remain required. Logical deletion does not erase WAL or old disk pages immediately.

See [access controls](../security/DATABASE_ACCESS_CONTROL.md) and the reviewed migrations for [structure](../../apps/api/migrations/0001_admission.sql), [commands](../../apps/api/migrations/0002_commands.sql) and [expiry and cleanup](../../apps/api/migrations/0003_lifecycle.sql).
