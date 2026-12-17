# ADR 0002 · Selective forwarding

Proposed 2026-12-18. With 100 endpoints a full mesh can require 99 outgoing peer paths per sender. Central mixing adds decode and encode work and complicates encrypted media. Prefer an SFU with adaptive subscriptions, audio priority and TURN fallback.

Compare LiveKit and Cloudflare under identical layouts, codecs and network traces. Measure publisher uplink, subscriber decode cost, join latency, loss recovery, relay share, billed bytes and forced removal. Verify encrypted frame coverage and key rotation before claiming confidentiality.

Reject a provider if it cannot enforce spending limits, revocation or required privacy. Keep provider-specific track identifiers out of persisted domain records. Switching providers can require renegotiation and fresh admission. No automatic failover across trust boundaries.

## Stage 0.1 review

A 100-person all-to-all subscription would create 9,900 directed deliveries per published track type. Selective forwarding still leaves receiver bandwidth and decoding limits. Compare bounded visible tiles and active audio subscriptions against overlapping speakers, a shared screen and low-end phones. Record missed speech and actual resolution per track. Reject selection policies that lose intelligibility or rely on server decoding in protected rooms.

Test deadline enforcement during control-plane loss with already connected peers. Short admission token lifetime alone cannot demonstrate disconnection. Verify removal at the media plane and reserve capacity for handoff before promising continuity.
