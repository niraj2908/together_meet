# ADR 0001 · Modular application

Proposed 2026-12-18. A small team needs transactional admission, independent recruitment rules and low laptop overhead.

Start with a modular monolith for control logic and one PostgreSQL database with separate privileges. Keep the media plane, untrusted execution and native assistance outside that process. A single undifferentiated API risks accidental data sharing. Microservices, Kafka and Kubernetes introduce deployment and consistency work without measured demand.

Test module import boundaries, role isolation and join latency during collaboration bursts. Revisit splitting if profiling shows persistent contention after query and scheduling fixes, or if isolation demands separate credentials and deployment.

## Stage 0.1 review

A shared process can use every credential it holds. Table privileges help prevent accidental access but cannot contain a compromised process. Before storing panel records, demonstrate that the room service cannot read them even with its full runtime privileges. Move recruitment behind a separately credentialed service if that test fails.

Write revocation events in the same transaction as membership changes. Crash between commit and delivery, replay events out of order and measure time to media cutoff under load. Require zero stale grants accepted after revocation at the issuer. Set a maximum downstream exposure window before trials and reject deployments that cannot enforce it during partition.
