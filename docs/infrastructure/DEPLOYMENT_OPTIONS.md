# Deployment options

Stage 0 provisions nothing. Review these official pages again before any external trial. Checked 2026-12-18.

| Option | Use and failure mode | Exit or gate |
| --- | --- | --- |
| Local processes and [Docker](https://docs.docker.com/desktop/setup/install/mac-install/) | Reproducible small database fixtures. VM memory and image churn limit parallel tests | Prefer native ARM images. Confirm Desktop license eligibility |
| [Cloudflare](COST_ANALYSIS.md) | Programmable media, additional signaling work and overage exposure | Block paid spillover. Keep room IDs independent of track handles |
| [LiveKit](https://docs.livekit.io/deploy/admin/quotas-and-limits/) | Managed pilot candidate. Exhaustion can reject joins | Simulate quota denial and rehearse self-host migration |
| [Vercel Hobby](https://vercel.com/docs/plans/hobby) | Possible static preview. Commercial eligibility and runtime limits require review | Keep a portable static build. No commercial deployment assumed |
| [Supabase](https://supabase.com/pricing) | Managed Postgres and identity candidate. Check storage, inactivity, egress, recovery and mail limits | Rehearse SQL export and identity migration separately |
| Self-hosted SFU and TURN | Greater routing control. Requires reachable UDP, TLS, patching, monitoring and funded bandwidth | No assumption of free public hosting or laptop uptime |

Before a cross-network pilot verify region, processor terms, deletion, HTTPS, restricted-network relay, health checks, rollback and [budget enforcement](COST_ANALYSIS.md). On media failure retain safe room state, disclose interruption and offer rejoin after authorization. Never reroute content to an unapproved processor.
