# Initial defensive threat model

Assets include live media, room authority, device control, code, candidate records and spending capacity. Treat browsers, invited members, provider callbacks, uploaded files and runner output as untrusted. Consider a malicious guest, compromised host, curious operator, stolen device, hostile dependency and automated quota abuser.

| Exposure | Required defense and verification | Residual risk |
| --- | --- | --- |
| Impersonation, forwarded invitation or guessed code | Label guest identity, use high-entropy expiring invitations, throttle code attempts and check waiting room admission after lock | A host can admit the wrong person |
| Session theft or host escalation | Rotate sessions, require fresh authentication for sensitive changes, reject client role claims and test revoked devices | Compromised endpoints can act before detection |
| Cross-room event, breakout or hiring leak | Authorize every resource and subscription, partition caches and search, test identifier substitution and stale sockets | Exported copies can escape policy |
| SFU access, false key substitution or downgrade | Bind authenticated membership to keys, rotate epochs and reject mixed security modes. Test late joins and removals | Timing, IP addresses and traffic volumes remain visible |
| Covert recording or AI forwarding | Separate affirmative grants, visible state and immediate stop. Inspect traffic under denied consent | External cameras and modified clients remain possible |
| File payload or terminal escape | Quarantine files, isolate origins and runners, deny network and credentials, test resource exhaustion | Browser and runtime defects remain |
| Helper misuse | Separate view/control, local termination, no unattended recovery. Rehearse network loss | Authorized views may reveal incidental data |
| Supply-chain compromise | Review lockfile, scripts, provenance and advisories. Rebuild a known revision | Upstream compromise may precede alerts |
| Relay abuse or room flooding | Expire credentials, limit creation by account, network and room, reserve quotas and reject replay | Distributed abuse can deny legitimate access |

## Incident procedure

The maintainer triages scope and affected rooms, disables risky issuance, revokes grants and isolates affected components. Preserve minimal redacted evidence with restricted access and expiry. Rotate exposed secrets, identify affected users, assess notification duties and coordinate private disclosure. Restore from a validated clean state, reapply deletions, test the original failure and record corrective actions before reopening. See [reporting](../../SECURITY.md).

## Boundary checks before pilots

- Browser to application origin. Simulate a stale service worker and account switch. Require no cached room responses, invitation material or previous panel state. A compromised application origin can still deliver hostile code.
- Control service to provider. Replay a signed callback after removal and interrupt revocation delivery. Require idempotent handling, bounded session expiry and reconciliation before readmission.
- Editor to repository and runner. Open a hostile preview and revoke access during execution. Verify that no repository token or private test fixture reaches the preview and that active jobs stop.
- Operator to storage. Restore a backup after deletion and simulate a support export. Require scoped, audited access and deletion replay before records become readable.
