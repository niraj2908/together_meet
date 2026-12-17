# Coding standards

Prefer strict types and runtime schemas at every network, worker and provider boundary. Distinguish organization, room, participant and device IDs. Reject unknown privileges. Derive roles and deadlines from server state. Use explicit units for bytes, bits and milliseconds.

Model joining, admitted, reconnecting and ended as explicit states. Make retries idempotent with bounded backoff. Ignore stale revisions and stop tracks, timers and workers on exit. Keep media state independent from layout renders.

Use semantic controls, externalized messages, locale-aware formatting and logical direction properties. Return stable error codes with user-safe recovery text. Allowlist logging fields. Exclude tokens, SDP, ICE candidates, raw payloads and names. Pair every permission change with a denial test.
