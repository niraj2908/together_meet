# Meeting media architecture · Stage 2.4

**Design only.** [Stage 2.3C](../reports/STAGE_02_3C_DEVICE_PREVIEW.md) ends at local capture. There is no WebRTC meeting connection, signaling route, media grant, infrastructure or key service in this checkout. [ADR 0009](decisions/ADR-0009-media-pilot.md) orders the experiments. [ADR 0010](decisions/ADR-0010-media-authority.md) sets mandatory enforcement gates.

## Boundaries

```mermaid
flowchart LR
    B[Browser and local device owner] -->|HTTPS commands and watches| F[Fastify control modules]
    B -->|WSS after control attendance| G[Signaling module in Fastify]
    G --> F
    F -->|Bounded pool| P[(PostgreSQL primary)]
    P -->|Committed cutoff work| F
    G -->|Authorized transport commands| S[Room SFU worker and forwarding guard]
    F -->|Lease or stop| S
    B <-->|ICE and DTLS-SRTP| S
    B <-->|Restricted path| T[Regional TURN relay]
    T <-->|Encrypted transport packets| S
    B -->|Candidate discovery| D[STUN]
```

Keep the [modular application](decisions/ADR-0001-architecture-style.md), one primary and one room region. Browser owns capture, playout, codec negotiation and local adaptation. Use separate source lifetimes for preview and live publication. Joining stays possible with both inputs off. Load media code only on explicit media use. Network and decode work never enter React render loops. Fastify validates small typed messages and asks the existing database authority for decisions. Only the native media worker handles RTP forwarding. No per-peer DB connection, media in SQL, general event broker or distributed cache.

**Existing constraints.** [Control commands](../../apps/api/src/auth.ts) and [guest moderation](../../apps/api/migrations/0008_guest_moderation.sql) recheck membership and deadlines. One [client watch](../../apps/web/src/live.ts) waits up to six seconds on the server with [three waits per caller and 160 total](../../apps/api/src/updates.ts), 32 executing controls and a [four-client runtime pool](../../apps/api/src/database/pool.ts). The [eight-read sample](../reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md) cannot establish headroom. See the offered-load model below.

## Admission and negotiation

```mermaid
sequenceDiagram
    participant B as Browser
    participant F as Fastify
    participant P as PostgreSQL
    participant S as Media adapter and SFU
    B->>F: Existing request, redeem approval, attach control
    F->>P: Validate each step under room lock
    P-->>F: Commit connected membership and revision
    F-->>B: Private control snapshot
    B->>F: Explicit media request with operation key
    F->>P: Recheck session, capacity budget and rights
    P-->>F: Commit grant digest and reservation
    F-->>B: One-use capability in response body
    B->>F: WSS bind with proof
    F->>P: Consume once under current authority
    P-->>F: Commit generation and allowed scope
    F->>S: Create paused transports after commit
    S-->>F: Transport parameters
    F-->>B: Negotiate on the bound socket
    B->>F: Requested tracks and transport proof
    F->>P: Validate current publication and receivers
    P-->>F: Bounded lease and absolute cutoff
    F->>S: Enable authorized paths only
    F->>P: Commit removal and cutoff work
    F->>S: Stop generation and purge queues
    S-->>F: Idempotent cutoff acknowledgement
```

No remote calls under row locks. A browser may decline or postpone media indefinitely without delaying redemption.

**Persistence delta to prototype.** Reuse [room, member, device, session, invitation, operation and removal records](DATABASE_SCHEMA.md). Extend restricted functions through reviewed forward migrations only. No direct table rights for the runtime or database access for the SFU. Add only the missing fenced placement (room, generation, region, owner lease and quota reservation), consumable grant digest with unique nonce and scoped delivery work keyed by binding generation and action. Keep provider mappings transient. A transport reservation does not allocate a second human seat. Before allowing real forwarding, extend the current terminal cleanup to hold draining seats and retry unacknowledged stops. Preserve denial evidence across crashes, exclude credentials and ephemeral connections from recovery and increment the recovery generation before reopening.

**Consistency.** Follow [transaction ordering](MEETING_LIFECYCLE.md) on one primary. Lock quota, account/session and device, root, child, invitation, member and grant rows in stable key order within each class. Re-read after waiting and check database time again before commit. A grant mutation binds actor, device, operation, room, request key and canonical input digest. Return current outcome for an identical authorized retry, reject altered input. Never reissue a raw capability. If its delivery is ambiguous, look up the operation, void an unused nonce or drain a consumed binding before replacement. Retry whole transactions only for [serialization failure and deadlock](TRANSACTION_PROTOCOL.md), at most twice with bounded jitter. An unknown outcome never means capacity full.

**Proposed signaling contract.** One versioned envelope per message. Bound fields to type, operation ID, session-scoped room alias, generation, membership revision, monotonic direction sequence and a closed payload. Derive identity and policy from the bound socket. Support bind, transport parameters, ICE candidates or restart, publish intent, subscribe set, acknowledgement, reconcile and stop. Acknowledge by operation ID and generation after confirmation. Reject invalid scope generically, refresh on stale revision, back off on overload and discard duplicate unsolicited events. On a 3 s acknowledgement timeout reconcile before repeating any intent. Validate codec, source, transport ownership and DTLS binding. Use reviewed negotiation libraries. With mediasoup send its transport, DTLS and RTP parameters and negotiate descriptions locally. Never blindly relay arbitrary SDP or allow client-selected network probes. Serialize negotiation per transport. A duplicate sequence returns the prior outcome only while authorized. A gap or new epoch pauses affected paths, requests an authoritative snapshot and discards obsolete candidates. Redact raw signaling and errors.

## Time, authority and recovery

```mermaid
stateDiagram-v2
    [*] --> ControlOnly
    ControlOnly --> Binding : Connected and opted in
    Binding --> Negotiating : Grant consumed
    Negotiating --> Live : Authorized path and keys ready
    Live --> Recovering : Path impaired or signaling lost
    Recovering --> Negotiating : Revalidated ICE restart
    Recovering --> Binding : Old binding fenced
    Binding --> ControlOnly : Denied or abandoned
    Negotiating --> ControlOnly : Failed and drained
    Recovering --> ControlOnly : Lease or retries exhausted
    Live --> ControlOnly : Stop and drain
    ControlOnly --> Closed : Leave or expiry
    Binding --> Closed : Invalidation
    Negotiating --> Closed : Invalidation
    Live --> Closed : Removal or end
    Recovering --> Closed : Revocation or deadline
    Closed --> [*]
```

- **Control** remains [authoritative](MEETING_LIFECYCLE.md). A waiting request has zero seats and at most five minutes. Approval holds one seat for ≤30 s. Redeem once and attach control within ≤15 s and the earlier hold. Count the host, reservations, reconnecting members and draining holds within 100 distinct root principals. Never extend start + 40 minutes. Deadlines fail at equality. A locked room permits existing eligible same-device recovery only.
- **Control loss.** Explicit disconnect or 20 s without authorized contact triggers absence. The 60 s limit runs from last good contact, not detection. On host absence freeze approvals and delegation, clear unused holds, allow only protective co-host locking and removal. Never transfer automatically. At host grace expiry deny, drain and end for everyone. For another participant only their own binding and seat drain. Loss of media alone does not change ownership. Deadline and lease enforcement cannot wait for a tab or a SQL sweep.
- **Media loss.** On a route change recheck control, retain existing authorized audio only while leased and reduce video first. If ICE fails or stays disconnected for 2 s, try [ICE restart](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/restartIce) on a live authorized binding. Allow one in flight and two restarts per 30 s. On signaling failure, back off with full jitter between 0 and min(8 s, 0.5 s × 2^attempt), at most five attempts per outage, bounded by remaining authority. Rebind via fresh proof and consume. Reset attempts only after 30 s stable. Once expired, close old paths and return to explicit retry if still eligible. Never restart stopped capture.
- **Sessions.** Reuse [session limits](../security/SESSION_SECURITY.md). Warn two minutes before the earlier personal cutoff. A 30-minute idle account or ten-minute restricted host/guest can expire inside a 40-minute meeting. Preserve current explicit renewal and guest stay rules and absolute deadlines. No renewal by watching, RTP, audio levels, signaling or lease checks. A 40-minute acceptance run must exercise actual renewal, interruption and refusal. Rotation invalidates the old socket and requires fresh authorization. Removal, logout and expiry override retry.
- **Cleanup.** Local stop detaches sinks, stops owned tracks, effects, audio graphs, timers, pending work and observers immediately. On leave or invalidation close sockets, producers, consumers, peer connections, relay allocations and key state. Handle late async results by generation. Reconcile missing acknowledgements against active bindings. Never re-enable a closed stream from a delayed callback.

## Connectivity, placement and pressure

Use [ICE](https://www.rfc-editor.org/rfc/rfc8445.html) to gather and check viable pairs with the assigned SFU. [STUN](https://www.rfc-editor.org/rfc/rfc8489.html) discovers mapped addresses. Prefer direct UDP. Gather authenticated [TURN](https://www.rfc-editor.org/rfc/rfc8656.html) candidates early, including UDP and [TCP/TLS](https://www.rfc-editor.org/rfc/rfc8835.html) client-to-relay paths. Test TLS on a dedicated 443 endpoint with a trusted certificate and explicit firewall policy. TCP head-of-line delay, proxies and captive portals can still block service. Verify the nominated path and actual traffic. If all paths fail, keep authorized control and offer retry. No open relay, TLS bypass, forced peer mesh or automatic provider switch.

Issue short-lived opaque TURN usernames and credentials only after authorization. Limit allocation rate, lifetime, bandwidth and destination to approved SFU ranges and ports. Test IPv4, IPv6, loopback, private and metadata address denial outside explicit SFU allowlists. Check renewal before expiry. Credential expiry alone does not destroy an allocation. Isolate relay networks and measure server-side traffic even after a client stops. IPs reach the SFU or relay. Offer relay-only policy where required and fail closed when unavailable.

Assign a region at creation from permitted residency, coarse opt-in reachability probes and measured headroom. Keep one fenced room owner on the primary and one router per room initially. During drain stop new placements, allow existing deadlines, then close. On worker loss invalidate its generation, wait for old-path cutoff proof, reserve replacement headroom and renegotiate only still-authorized devices with fresh epochs. If the primary or approved spare is unavailable, freeze changes and let leases expire. No dual writers, room resurrection, silent residency change or indefinite buffer. Scale independent rooms first. Replicas require shared atomic abuse and cost budgets, coherent CSRF/session handling and tested cross-process invalidation. Test inter-router forwarding only if single-router ceilings or measured inter-region latency require it. Recheck all cross-region keys, processor rules and cost.

Provisional bounds subject to [load tests](../engineering/MEDIA_VALIDATION.md):

| Boundary | Limit and overflow response |
| --- | --- |
| Media join | One binding attempt per device, four concurrent new negotiations per room, 16 per process. Defer before allocation with jittered retry hints. Never queue behind admission deadlines. Existing controls retain separate limits. |
| Socket | One bound socket per device and room. 16 unbound per process. 32 KiB message, 64 queued messages or 128 KiB each direction, whichever comes first. Cap 20 messages/s sustained, 40 burst. Coalesce desired layers. Drop stale generations, resync or close slow clients. |
| Worker | Apply the [worker placement gates](../infrastructure/MEDIA_CAPACITY.md) including repair, bursts and spare capacity. Shed effects and high layers, then new publications and media joins. Prioritize stop, audio and lease checks. Reject excess without claiming a full room. |
| Forwarding | Target at most 80 ms video and 120 ms audio waiting per destination and a 256 KiB total queue cap. Drop obsolete video frames first, rate-limit keyframe requests to one per source per second, discard late audio. Verify actual native behavior. |
| Revocation | Store work transactionally. Bound in-memory dispatch to 64 per batch, retry with jitter capped at 2 s, escalate oldest unconfirmed at 5 s. Never evict a stop for ordinary traffic. Freeze new grants on backlog and enforce independent cutoff. |

## Control-plane capacity · offered demand

[Stage 3A](../reports/STAGE_03_A_MEDIA_PREFLIGHT.md) observed a 100 ms optional-read queue breach with eight simultaneous callers. Preserving one spare checkout and spacing eight arrivals by 25 ms passed a smaller trial. This pacing belongs to the test harness. Production qualification still requires measuring actual checkout and lock wait separately, including retries, revocation priority, missed renewals and multi-room waves.

[3A-R1](../reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md) evaluated a single active transaction per root in the test harness. It releases checkout capacity for independent roots but exposes more of the serialization as dispatch delay. Keep it experimental. A room already executing a transaction remains a blocking dependency even with a reserved checkout. No control queue can substitute for autonomous forwarding expiry.

One foreground tab per connected person, 100 per room. Counts below are **hypothetical offered work** before denial, jitter, network gaps, retries and cleanup. Use the [existing watches](decisions/ADR-0008-meeting-updates.md) and [local request ceilings](../reports/STAGE_02_3B_GUEST_ADMISSION_AND_MODERATION.md). Media checks and batching are proposals. One DB call here means one logical transaction using one pool checkout, irrespective of SQL statements. Instrument round trips too.

| Rooms | Waiters / excess over 160 | Quiet watch requests/s | Watch DB/s | Lease decisions/s | Total DB/s individual / batched |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 100 / 0 | 16.67 | 33.33 | 25 | 58.33 / 38.33 |
| 2 | 200 / 40 | 33.33 | 66.67 | 50 | 116.67 / 76.67 |
| 3 | 300 / 140 | 50.00 | 100.00 | 75 | 175.00 / 115.00 |

For M attendees use M/6 quiet watches per second with two reads each, plus M/4 fresh media decisions per second. Test 20 balanced phase slots per room in each four-second cycle, five devices per 200 ms slot. Assign the first renewal early within four seconds, offset rooms and use a fixed per-room jitter offset within each slot so renewals stay four seconds apart. Keep one pending check per binding. Group up to five due bindings of the same room per transaction without waiting for a full group. This ideal gives five transactions/s/room. Partial groups or delayed responses cost more. Every binding still requires its own current session, device, room, sender/receiver permissions, revocation state, generation, monotonic sequence and absolute limits under ordered locks. Return distinct results. Never reuse a previous allow. On uncertainty withhold renewal.

| Rooms | Five actions per room, DB calls separate / one wake | Reconnect devices/s | Control reads/s | New media DB/s | Total reconnect DB/s without / with resume |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1,005 / 205 | 20 | 40 | 60 | 100 / 120 |
| 2 | 2,010 / 410 | 40 | 80 | 120 | 200 / 240 |
| 3 | 3,015 / 615 | 60 | 120 | 180 | 300 / 360 |

- **Moderation.** Offer five revision-valid changes per room in one second. Each costs one transaction. A full wake costs up to 100 fresh reads plus 100 re-armed watches. Separate waves assume each cohort has re-armed. A coincident burst within 50 ms may share one wake for ordinary changes. Never merge commands, decisions or cutoff events. Mark dirty during re-read, compare fresh tags and repeat on a newer version. Individual revocations bypass batching. Figures are incremental demand, not guaranteed service.
- **Storm.** Spread one reconnect per device over 5 s. Count one sync and one initial watch read, one grant, one bind and one activation. Add one mutation where explicit resume is needed. Delayed second watch reads, establishment retries, stop work and ongoing renewals are additional. Also test all arrivals at once. With four concurrent attempts per room, matching 20/s requires mean slot time ≤200 ms. Otherwise reject early with jittered retry hints and measure recovery against the original clock. The 16 unbound socket cap still applies.
- **Admission boundary.** At three rooms the quiet watch budget alone reaches 3,000 reads/min. Keep 120 reads and 60 actions per caller per minute and 600 aggregate actions/min, plus existing guest, session and abuse limits. Charge original attempts before coalescing. Count media operations against applicable shared controls and add narrower per-operation budgets before any trial. Two or three full rooms cannot be placed in one process under the wait cap. One full room still needs reserves for waiting users, extra tabs, churn and account traffic. Refuse new placements before those reservations run out. More processes require coherent global limits and tested invalidation first. No Redis dependency is justified by arithmetic.

### Scheduling and measurement gate

Preserve four runtime clients and ≤32 executing controls. Proposed scheduler shares that ceiling with media authority calls. Count work waiting for checkout too. Bound pending work to the remaining slots and dispatch at most four checkouts. Reserve one slot of progress for revocation, expiry and terminal work by capping ordinary concurrent checkouts at three. Use deadline order within priority and fair rotation across rooms. Give remaining slots to due authority checks and expiring attach/redeem, then mutations, then fresh snapshot reads. Never wait on a socket with a checkout. Reject excess before buffering, shed new binds first, then optional refresh. Never discard durable cutoff work. Return unavailable, never stale success or a false capacity result. Back off with jitter and respect all original deadlines. If a revoke cannot commit, disclose failure, suspend affected renewals and force reconciliation.

Use mean checkout occupancy t including locks. At a planning t = 5 ms, utilization = calls/s × 0.005 / 4. One quiet room unbatched is 7.29%, a 1,005-call second demands 125.63%, and three storm rooms with resume demand 45% before other work. A serialized 5 ms root lock alone caps one room at 200/s. These are sensitivity points. Measure actual checkout, pool wait, lock wait, commit, fan-out, renewal slack and authorization age independently.

Qualification requires p95/p99 checkout wait ≤25/100 ms, root-lock wait ≤50/150 ms, p95 busy clients ≤3 of 4 over one-second samples, zero outstanding work after drain and zero missed safety cutoffs. Cancel optional work after 100 ms queue wait or sooner at its deadline. Deny late authorization. Resolve ambiguous mutation outcomes by operation key before retrying. In healthy operation ≥99% of renewals must reach the guard with ≥2 s remaining on the prior effective lease, excluding intentional earlier termination. Check the primary after waiting, schedule from validation time and discard late renewals even if the API replies successfully. A session near a hard boundary expires naturally. Record failed and timed-out requests in the denominator. Apply [control and recovery SLOs](../engineering/MEDIA_VALIDATION.md) within the declared envelope. Overload tests require bounded denial, observed recovery after drain and no authorization leak, never successful service above the caps.
