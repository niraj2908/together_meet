# ADR-0011 · Local scheduling on the meeting root

2026-12-29 · Implemented locally, pending maintainer review

## Decision

Store the selected UTC instant and organizer's IANA zone on the existing PostgreSQL root. Resolve local minutes in browser and API using native Intl and round-trip them in PostgreSQL before writing. Offer both UTC instants in a fold. Reject gaps, invalid dates and time-zone disagreements. The committed instant stays fixed across rule updates. Operators must reconcile time-zone database changes before public scheduling.

Keep one state machine. Derive lobby eligibility from server time and materialize transitions under the root lock. This avoids cron, parallel calendar authorization and races copying participants. The organizer must explicitly start. Earlier sessions can expire without invalidating an unlaunched booking. Use server revisions for conflicts and session receipts for ambiguous retries.

## Bounds and trade-offs

- Up to 50 upcoming bookings per verified organizer over 90 days. Ten per page. Concurrent edits can shift pages, so refresh before relying on order. One live root per owner. Up to 16 private templates.
- Up to 256 successful planner writes per session and 256 share records per room on planner issuance. General and targeted scopes are exclusive. Changing scope requires revocation. Codes remain independent of the link and rotating only a code keeps valid pending requests. Full link rotation cancels unresolved authority.
- No calendar provider, recurring series, durable job queue or email dispatch. The identity-only disaster drill omits schedules and templates. Require a deletion-aware recovery design, clock and tzdata compatibility tests and distributed abuse controls before offering durable hosted bookings.

Revisit pagination, limits and background expiry if [measurements](../../reports/STAGE_02_5E_SCHEDULING.md) show excessive work, missed cutoffs or material organizer friction. Keep authority on the same root.
