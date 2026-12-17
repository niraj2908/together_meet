# Acceptance gates

These are proposed tests. Record failures and exclusions alongside results.

1. R1–R2 and I1. Exercise each identity path, mark guests unverified, race lock against admission, expire invites, revoke devices and replay stale grants across breakouts. Require zero unauthorized joins or events.
2. R3–R4, R6 and V2. Run a full 40-minute session with 100 simultaneous real participants including the host on multiple networks. Log join success, audio gaps, freezes, effective resolution, TURN share, memory and reconnect percentiles. Repeat under loss, handoff, screen share and forced relay. Require audio fallback before video recovery. Separate synthetic tests from real attendance.
3. R5 and A1–A2. Deny, withdraw and add a late joiner during capture. Require capture paused until all required grants exist. Inspect outbound requests for zero unauthorized AI content. Verify transcript search, export and deletion with a revoked member.
4. V1. Compare manual and gesture results with camera permission denied, effects disabled and reduced motion. Verify no extra frame upload.
5. D1–D3. Merge concurrent edits after a partition, restore a snapshot, run bounded tests and interrupt a looping job. Verify zero access to host files, credentials or other rooms.
6. H1–H2. Test every round with candidate, panel and unrelated recruiter accounts. Require no private records in candidate APIs, events, exports, caches or search.
7. T1. Refuse control with view-only approval. Test local stop, expiry, disconnect and restart. Require immediate local revocation and fresh approval after termination.
8. E1. Verify that the forwarding service cannot decode protected tracks. Substitute a device key, replay frames and attempt an unsupported join. Require rejection without fallback. Verify that late joiners cannot decrypt prior epochs and removed devices cannot decrypt new ones. Check coverage labels for all side channels.

Before pilots set explicit numerical quality thresholds using baseline evidence and freeze them before confirmation trials. Apply [accessibility](../design/ACCESSIBILITY.md) and [security](../security/SECURITY_REQUIREMENTS.md) to each gate.
