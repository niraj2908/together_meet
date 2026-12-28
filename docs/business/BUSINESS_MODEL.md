# Sustainable access and service limits

Free personal access is a product goal. Together Meet currently runs locally. There is no hosted offering, billing integration or guaranteed service allowance. Development must remain at ₹0 additional spend.

## Access principles

- Guests should be able to request entry without purchasing a subscription. The host must still approve admission. A meeting invitation is never an account credential.
- Treat accessibility, privacy, revocation, consent and safe exit as baseline protections. No plan can grant a role, turn on a sensor, read private records or authorize external processing.
- Keep account recovery, export where authorized, consent withdrawal and deletion available through changes in service status. Enforce the same identity and ownership checks.
- Do not sell personal data, target ads using meeting activity, monetize private content or train models on it. Keep analytics separate from service accounting.

## Limits a future service must explain

| Limit | What counts | What users should see |
| --- | --- | --- |
| Room occupancy | A person counts once, including the host. Active reservations and reconnect grace hold seats. Waiting requests hold none | A clear capacity response without disclosing a private roster |
| Room duration | Server time since the host started. Reconnect and ownership transfer preserve the original deadline | The same deadline for everyone, including late joiners |
| Resource consumption | Transport endpoints, forwarded bytes, relay paths and concurrent work can grow independently of human seats | The supported envelope before entry and a clear fallback or refusal when resources are unavailable |
| Workspace capabilities | An active entitlement permits consideration of an action. Membership, resource authority, safety and consent must still pass | A distinction between unavailable functionality and a denied action without exposing sensitive policy data |

The [commercial architecture](COMMERCIAL_ARCHITECTURE.md) describes enforcement. The [cost methodology](UNIT_ECONOMICS.md) distinguishes resource estimates from provider meters. No hosted use is authorized without tested [hard spending controls](../infrastructure/COST_ANALYSIS.md), even when an advertised allowance appears sufficient.
