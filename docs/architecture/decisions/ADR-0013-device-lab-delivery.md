# ADR 0013 · Temporary HTTPS for synthetic browser checks

**Implemented locally, pending owner review · 2026-12-31.** [ADR 0012](ADR-0012-media-qualification.md) remains in force. No network media or independent egress qualification. The only network operation in scope is delivery of one synthetic test page. Private binding and trust changes need separate owner action.

## Decision

The owner observed `insecure-context` on iPad in both Safari and Chrome with a data URL. Timing and trace replay worked. This result cannot determine codec support. Preserve portable files and add a separate [Node HTTPS listener](../../../tests/browser/lab-https.ts). Sharing the development server would expose unrelated functionality. A persistent development CA retains signing power across runs. Public tunnels introduce an external operator. Revisit if a managed, owner-approved isolated test origin becomes available.

- Compile once into memory. Serve authenticated GET and HEAD only at the exact authority and `/`. No application, file lookup, uploads, redirects, CORS, cookies or request logging. No-store, frame denial, permissions restrictions, inline hash and denied connections limit the page. The page continues offline after delivery.
- Loopback by default. Interactive LAN consent names one Mac interface, private IPv4 and distinct on-subnet device. Check the local binding and remote address on each connection and request. Stop on loss of the selected address. IP filtering alone cannot identify hardware or detect every network change. Keep the network isolated. Use a separate random 128-bit HTTP Basic password inside TLS 1.2+ and a private 0700 run directory with 0600 files.
- [OpenSSL](https://docs.openssl.org/3.0/man1/openssl-req/) creates a fresh P-256 root and one [server certificate](https://support.apple.com/en-us/103769) with SHA-256, single IP SAN and serverAuth. No signing service. [Key generation](../../../tests/browser/lab-certificate.ts) uses process pipes, with explicit buffer clearing after use. Public root and leaf have one-day validity. Full root trust is broader than the lab. Certificate expiry cannot remove the profile. [Cleanup is mandatory](../../engineering/OFFLINE_BROWSER_MATRIX.md).
- Bound to six simultaneous connections, 96 sockets total, 64 requests and 12 authentication challenges. Close on excess or ten minutes by either elapsed clock. Recheck on wake and before serving. Interrupts and normal exit remove the run directory. Force kill or power loss can leave files. Previously delivered pages and device trust are outside server control.

## Evidence and limits

[Loopback tests](../../../tests/integration/lab-https.test.ts) used request-scoped CA trust, verified denial, shutdown and cleanup. [Address and clock tests](../../../tests/lab-https.test.ts) used fixtures. No LAN activation, certificate installation or firewall change. A 24,163-byte standalone page grew by 2,765 bytes from R3. No application import, dependency or additional spend. Reassess before sharing across networks, changing assets or extending time limits.
