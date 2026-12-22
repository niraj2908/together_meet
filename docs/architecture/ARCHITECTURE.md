# Proposed architecture

## Trust and data flow

1. A responsive PWA requests a room through HTTPS. The control service validates session, mode, rate and [budget](../infrastructure/COST_ANALYSIS.md), then stores room policy and expiry in PostgreSQL.
2. Invitations lead to pending membership. Approval reserves a seat. Redemption and control attachment precede any media grant. Keep [scoped meeting watches](decisions/ADR-0008-meeting-updates.md) for room updates. The [Stage 2.4 proposal](MEDIA_ARCHITECTURE.md) reserves an authenticated WebSocket for authorized media negotiation. Recheck permissions on subscription, mutation and recovery.
3. Browsers negotiate WebRTC with an SFU using ICE and TURN when necessary. Subscribe to audio first, then visible video layers. Keep provider secrets server-side. A provider adapter creates grants, reconciles tracks, disconnects members and reports usage. Test each operation against the actual provider.
4. Separate room, collaboration and recruitment modules own their tables and authorization. Store membership version, role, room deadline and consent revision transactionally. Deliver revocations after commit with retry and short grant expiry. Deny sensitive actions during uncertain state.
5. Optional workers handle local captions and effects. A separately isolated runner and independently reviewed attended native component have no general database or production access. See [security requirements](../security/SECURITY_REQUIREMENTS.md).

## Failure and privacy

A database outage blocks admission and new permissions. Existing media needs an enforceable expiry independent of UI timers. Reconcile orphan sessions before reopening. Stop privileged processing when consent state is stale. Separate transport-only and verified encrypted modes. Never substitute server transcription when local inference fails.

Follow [decisions](decisions/README.md) and the [candidate evaluation](TECHNOLOGY_EVALUATION.md). Avoid queues and service splits until measured contention or a specific trust boundary warrants them.
