# Security release requirements

Reference baseline checked 2026-12-18 against [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), [WebRTC security architecture](https://www.rfc-editor.org/info/rfc8827/), [SFrame](https://www.rfc-editor.org/rfc/rfc9605.html) and [MLS](https://www.rfc-editor.org/rfc/rfc9420.html). No compliance or cryptographic implementation is claimed.

## Identity and transport

Use reviewed password hashing, verified provider callbacks with state, nonce where applicable and PKCE, origin-bound passkeys and explicit account linking. Use Secure, HttpOnly, SameSite session cookies with CSRF checks, WebSocket origin checks and restrictive content policy. Limit anonymous host lifetime, creation rate and sensitive privileges. Require reauthentication for host transfer. Scope media credentials to room, participant, audience, expiry and publish rights. Revoke at issuer and media plane, disconnect active sockets and prevent stale rejoin.

TLS and DTLS-SRTP protect transport. An SFU terminating transport may access payloads. E2EE requires reviewed endpoint frame protection and authenticated group key distribution. Evaluate SFrame with a reviewed group protocol such as MLS. Authenticate device bindings and verify roster changes independently of signaling. Rotate keys on join, leave, revocation and compromise. Prevent access to previous or future epochs as appropriate. Reject downgrade, missing keys and unsupported clients in protected rooms. Test tampering and replay. State coverage separately for media, chat, files and metadata. No proprietary cryptography.

## Files and execution

Use size limits, type verification, quarantine, scanning, opaque storage names, isolated download origin and short-lived authorized retrieval. Block access on scanner failure. Disclose when encryption prevents inspection.

Try browser-local execution in a sandboxed separate origin with no ambient credentials, network, host bridges or filesystem grants. Expose only an ephemeral virtual filesystem and narrow validated messages. Limit CPU, memory, output and lifetime. Workers alone are insufficient isolation. Native compilers, OS processes, unrestricted package managers and debugger backends may need independently isolated disposable infrastructure. Require reviewed sandboxing, denied egress and no host mounts, sockets or secrets. Disable unsupported runtimes. The IDE terminal must never reach participant machines, production hosts or infrastructure secrets.

## Together Assist

Required independent security review before control work. [Browser screen capture](https://www.w3.org/TR/screen-capture/) supplies selected media without general OS input authority. A native attended component would require separate platform review. On macOS evaluate [screen recording](https://support.apple.com/guide/mac-help/mchld6aa7d23/mac) and [Accessibility](https://support.apple.com/guide/mac-help/mh43185/mac) permissions separately. Other OS permissions remain unverified.

Identify the helper and obtain explicit device-owner approval separately for viewing and control. Bind temporary grants to that pair and session. Maintain a visible local indicator and emergency stop independent of network delivery. Revoke immediately on local cancellation, OS permission loss, disconnect or expiry. Fail closed on heartbeat loss. No automatic resume, unattended access, hidden persistence, automatic privilege escalation or silent clipboard or file access. Test restart, helper substitution and loss of focus before release.

## Protected rooms and privileged integrations

For [E1](../product/FEATURE_MATRIX.md), distinguish audio, video and screen tracks from chat, files, IDE state and captions. Disable side channels lacking equivalent protection in protected rooms. Keep media keys on approved endpoints. Forbid server plaintext recording, translation, scanning and mixing in this mode. Disable file delivery when required inspection cannot run safely. Warn that compromised clients, malicious client updates and authorized recipients can expose plaintext. Test stale service workers and reject incompatible builds.

Deny anonymous hosts access to recruitment records, execution, repository grants and Assist control. Never log invitation secrets or expose them through referrers. Authenticate provider events, reject replays and reconcile against authoritative membership. Keep repository tokens outside editors and runners. Require separate repository and action approval, short expiry and revocation on unlink. Treat previews, extensions and terminal output as hostile.

For Assist, authenticate both devices and the native client, verify signed updates and reject replayed input or messages from unrelated origins. Stop control on screen lock, target change or loss of the local safety indicator. Require fresh owner approval before resuming.
