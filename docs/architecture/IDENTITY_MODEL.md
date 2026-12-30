# Identity and room boundaries

Stage 2.0 design for [R1, R2, R6, I1, E1, D1–D3, H1–H2 and T1](../product/FEATURE_MATRIX.md). These are logical records. Stage 2.1 maps a subset into the [trial schema](DATABASE_SCHEMA.md). A room person UUID denotes one known principal across devices. [Stage 2.2A](../reports/STAGE_02_2A_SESSION_FOUNDATION.md) verifies live account session ownership against a separately bound room device. [Local sign-in](../reports/STAGE_02_2B_AUTHENTICATION.md) proves knowledge of a password. An unverified address cannot prove mailbox control or authorize linking. A new device session inherits no admission or host role. [Provider sign-in](../security/SESSION_SECURITY.md) runs only in an isolated trial. Live federation remains gated. Public rooms now project random membership aliases. The [data register](../security/DATA_CLASSIFICATION.md) gives minimum attributes, readers, writers and deletion deadlines for each.

In [local instant rooms](../reports/STAGE_02_3A_MEETING_FOUNDATION.md), a verified account owns through its creating device. An anonymous host has a distinct, accountless room member and one separate HttpOnly grant. If launched after sign-in, the account session is an additional revocation dependency and quota anchor. It cannot independently supply the grant. A registered account can request entry using a general link regardless of mailbox status. A second session can see or withdraw that account’s pending request. Its originating device remains bound and revocation retires the request.

[Guest attendance](../reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) creates a separate, accountless member and device in one room per anonymous context. It needs both the browser binding and an independent HttpOnly grant. A registered device instead uses its original account session. Live watches and redemption require the bound device, even when another device can inspect or withdraw an account request via the older request API. Participants see escaped, self-declared guest labels or neutral room-local aliases. They never receive mailbox addresses or internal IDs.

## Relationships

```mermaid
erDiagram
    ACCOUNT ||--o{ AUTH_IDENTITY : links
    ACCOUNT |o--o{ DEVICE_SESSION : authenticates
    GUEST |o--o{ DEVICE_SESSION : resumes
    ANONYMOUS_HOST |o--o| DEVICE_SESSION : binds
    ACCOUNT |o--o{ MEETING : owns
    ANONYMOUS_HOST |o--|| MEETING : creates
    MEETING ||--o{ INVITATION : scopes
    MEETING ||--o{ PARTICIPANT : identifies
    ACCOUNT |o--o{ PARTICIPANT : represents
    GUEST |o--|| PARTICIPANT : represents
    ANONYMOUS_HOST |o--o| PARTICIPANT : represents
    PARTICIPANT ||--o{ MEMBERSHIP : requests
    INVITATION |o--o{ MEMBERSHIP : initiates
    ROLE ||--o{ MEMBERSHIP : limits
    ROLE }o--o{ PERMISSION : allows
    MEMBERSHIP ||--o{ CONNECTION : permits
    DEVICE_SESSION ||--o{ CONNECTION : opens
    MEMBERSHIP ||--o{ CONSENT : records
    PARTICIPANT |o--o{ REMOVAL : blocks
    MEETING ||--o{ REMOVAL : retains
    MEETING |o--o{ AUDIT_EVENT : concerns
    DEVICE_SESSION |o--o{ AUDIT_EVENT : originates
```

Each participant and device session belongs to exactly one account, guest or anonymous host. Each meeting has one account owner or one anonymous host. Enforce exclusive foreign keys, including the scope of a temporary principal. A removal keeps its meeting and keyed principal reference when the participant row is erased. Audit references are optional pseudonyms that cannot impede erasure.

## Ownership and trust

- **Identity service.** Allocate internal random UUIDs for entity keys except the named policy keys below. Create an account pending verification and an authentication identity for each credential or explicit link. Require a unique provider namespace and stable subject, or unique passkey credential ID within its relying party. Scope organization issuers to the tenant and verify both issuer and audience. A verified mailbox is evidence of control only. Reject sign-in for disabled accounts and conflicting links. Unlink after fresh proof and only with a viable recovery method.
- **Local assurance.** [Offline challenges](DATABASE_SCHEMA.md) prove a test interaction only. The address comes from the active issuer session. A verified test identity must sign in again for any new authorized host action. Verification never converts a guest, anonymous creator, invitation, waiting request or previous membership. Keep real mailbox verification, identity proofing and explicit account linking separate.
- **Account lifecycle.** A reset can replace only an existing verified identity’s password. It preserves verification provenance and confers no session or room role. [Deletion](../security/SESSION_SECURITY.md) removes the sign-in identity and ends dependent authority. Any later registration of the address has a fresh UUID and inherits nothing. Unverified accounts lose access at creation plus 24 hours even before maintenance runs.
- **External binding.** [Stage 2.5C-1](../reports/STAGE_02_5C_1_EXTERNAL_AUTHENTICATION.md) supports a secondary sign-in for an existing verified password account in isolation. Resolve only by canonical provider issuer and immutable subject. Ignore provider email, handle and profile. No account creation, merging, local assurance upgrade, provider import or automatic re-link. A password replacement removes linked sign-ins. Local unlink requires a usable password and revokes all sessions.
- **Passkey ownership.** A verified synthetic password account has one random 32-byte RP user handle per enrollment lifetime, independent of email, login sessions and meeting IDs. Multiple discoverable credentials share it. A user-supplied label is display text only. A login resolves the credential and handle together, then creates a distinct account session. Replacement of the underlying identity or password breaks this association.
- **Ephemeral identities.** Explicit request creates a guest for one meeting. A self-declared, length-limited name is untrusted text. Escape output, flag unverified names and separate badges from names. Anonymous creation atomically binds a separate restricted owner and one session to one instant room. No shared host code, passwordless recovery by display name or promotion through registration. Require fresh admission after changing principal. Never automatically migrate role, seat or consent.
- **Device sessions.** A successful sign-in or scoped temporary grant creates a revocable session. Separate per-device IDs from rotated bearer handles. One account can use many devices. A connection is a short lease issued only to a current session for an admitted membership of the same subject. A valid session by itself has no room rights. Store provider handles only in short-lived mappings.
- **Room service.** A creation transaction sets the meeting owner, policy, mode and start window. A scheduled owner need not yet participate. The planner copies title, wall time and zone only. Recipient lookup resolves a verified account at issuance. Later email reuse cannot reassign the target. Generate independent public references for meeting, invitations and room-local roster aliases. Return only alias, display label, trust badge and necessary room state to the authorized audience. Exclude account identifiers, email, provider subjects, device keys unrelated to verification and internal IDs from roster, events, errors and exports.
- **Ownership change.** Keep the two public participant aliases and account sessions. Rotate both meeting device epochs and membership revisions. Move the owner reference and live quota to the accepting co-host. The original creator retry fence conveys no authority. Revoking the former owner's account revokes that person's devices only. [Independent grants](../security/AUTHORIZATION_MATRIX.md) never follow the host role.
- **Participation.** The participant is one person as represented in one root meeting. Uniqueness on meeting and principal kind/key deduplicates an account across devices. An invitation grants a route to request membership. It can optionally target an account or assigned candidate and round. Anonymous bearer possession cannot meet a target condition. Owner bootstrap and approved breakout assignments need no invitation. Membership is a participant's versioned relationship with a specific room, including a waiting request before any rights vest.
- **Policy.** Roles and permissions are versioned allowlisted names. Bind roles to memberships. Keep independent grants for organization, round, document, runner job and attended device session. A role has no effect outside its resource and time window. Apply the [matrix](../security/AUTHORIZATION_MATRIX.md) to every read, write, event and delivery.
- **Privacy and safety.** Record a consent decision for one purpose, subject, scope, audience revision and processing destination. Recheck before each processing interval. A removal is an independent denial keyed to the root meeting and principal, even after a socket or membership is deleted. Record only redacted security events for privileged changes and abuse investigation. Audit history never reconstructs live grants.

## Constraints to prove under persistence

Use composite room and meeting references to reject cross-room substitutions, including invitation, participant, membership, consent and connection joins. Use a non-null root room key for the main room. Require one participant per root principal, one current membership per participant and room, one seat per root participant and at most one active host per meeting. Separate lifecycle revision from role and consent revisions. Partial uniqueness may depend on explicit live state. Expiry must update that state under lock. A time-dependent index predicate cannot maintain the invariant.

Breakouts require an admitted parent, their own resource checks and a current assignment. Invalidate old subscriptions, keys and grants before moving. Count the person once across rooms. On removal, invalidate all child access and device leases, rotate affected keys and deny old revisions at the issuer. A genuinely new anonymous principal may evade recognition. Require waiting approval, invitation rotation and lock controls without fingerprinting. A shared account can also mask multiple humans. Measure real attendance independently of seat counts.

[Local placement](DATABASE_SCHEMA.md) attaches to the root member and uses that member’s current device and revision. The host and co-hosts remain in main. Entering a group confers no evaluator, workspace, consent or media rights. Separate future media grants must bind the child and current membership revision.

For panel data, prove the complete room runtime cannot read the records under [ADR 0001](decisions/ADR-0001-architecture-style.md). Require separate credentials and an independently isolated process if the shared process can reach panel data. No recruitment records until this passes. See [session binding](../security/SESSION_SECURITY.md) and [room transitions](MEETING_LIFECYCLE.md).
