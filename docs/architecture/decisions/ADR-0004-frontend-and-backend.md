# ADR 0004 · Frontend and backend

Implemented locally 2026-12-18. Pending review by Niraj Kumar Singh.

## Decision and alternatives

Use React with Vite's built-in TSX support. Vanilla DOM would reduce bytes today. React gives the diagnostics state, later room controls and cleanup a common component model. Server rendering, a second routing layer and an external state store have no current consumer. The measured JavaScript cost is 223,503 bytes before compression, 69,524 with Node gzip. Reassess before making a low-bandwidth join path depend on this bundle.

Fastify owns one modular API. Its injection and lifecycle hooks justify 44 installed transitive packages over plain Node HTTP. Nest would add conventions without a second domain, and Go would require another build and contract toolchain. Revisit using real admission latency, memory, authorization and isolation evidence before scaling.

Use one platform-neutral closed literal schema per health state. The API returns those values directly and the client checks the exact successful object shape. No dependency is needed for three single-field literals. Evaluate JSON Schema with Fastify serialization or a shared validator such as Zod before adding structured input or evolving versions. Adding fields today requires coordinated consumer changes.

## Local security and trade-offs

A tested two-port Vite proxy connected correctly, but dev module requests exposed absolute source paths. Serve a fresh Vite build from memory on the Fastify loopback origin. Only explicit output routes exist. No dev filesystem server, CORS grant, HMR socket or inline script exception is needed. Restart after edits. One warm run reached readiness in about 0.61 s. Reconsider watch mode if restarts impede work, while retaining the asset allowlist and policy tests.

The API-only entry emits lifecycle events and serves no HTML. The diagnostics policy allows scripts, styles, images and requests from self. Deny embedding, base changes, forms, camera, microphone, display capture and geolocation. API responses default to no content execution. Before deployment, define a trusted HTTPS origin, apply headers at the serving edge, verify host and origin controls, add abuse protections and retest caching. Review permissions explicitly before any capture work. Permission denial provides no encryption.

See [verification](../../reports/STAGE_01_FOUNDATION.md) and [application boundaries](ADR-0001-architecture-style.md). Retain one process until resource measurements or a trust boundary justify separation. No hosted service or paid dependency is required.
