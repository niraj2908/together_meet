# Data classification and lifecycle

Proposed defaults require review before persistence. Never collect content for diagnostics.

| Class | Examples and authorized readers | Default handling and deletion |
| --- | --- | --- |
| Public | Approved product documentation | Review before publication and retain revision history |
| Operational | Coarse health counters for operators | Aggregate without names or raw IPs and expire after a proposed seven days |
| Sensitive metadata | Membership, schedule, device sessions and consent receipts for scoped services | Minimize identifiers, expire live state at room end and set explicit schedule and receipt TTLs before persistence |
| Restricted content | Media, chat, files, transcripts, bookmarks and code for current authorized audience | Memory by default. Saved items require declared purpose, audience and expiry. Delete derivatives and search indexes too |
| Recruitment restricted | Resumes, notes, panel chat and reports for assigned reviewers | Separate records and configurable round retention. Block saving without expiry. No candidate access to panel data |
| Secrets | Session tokens, invitation material, signing and encryption keys | Restrict by service, avoid plaintext storage and logs, expire and rotate on compromise |

Encrypt backups with separately controlled keys, restrict restore access and set finite expiry before enabling backups. Maintain minimal deletion markers through the restore window. Replay them before serving restored data and verify sample removals. Track exceptions with purpose, owner and end date.

## Retention gates

Discard raw gesture frames, landmarks and intermediate speech buffers after local processing. Clear ephemeral runner files, terminal history and Assist input buffers at termination, including crash recovery. Exclude these from telemetry and backups. Treat provider IP logs, crash reports and support traces as sensitive metadata. Document each processor's location, readers, expiry and deletion evidence before use. Block persistence when any required retention setting is missing.

Test deletion across primary storage, replicas, caches, exports under service control and processor copies. Track failed deletions with minimal identifiers, retry and escalate overdue requests. Never report completion while required copies remain pending. Explain that the service cannot erase recipient-controlled downloads.
