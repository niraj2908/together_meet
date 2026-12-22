# Technology evaluation

## Stage 2.0 recommendations

The latest [engine](decisions/ADR-0005-database-engine.md), [access](decisions/ADR-0006-database-access.md) and [authentication](decisions/ADR-0007-authentication-strategy.md) reviews supersede the preliminary preferences below. [Stage 2.1](../reports/STAGE_02_1_DATABASE_FOUNDATION.md) exercises native PostgreSQL and parameterized pg locally. Hosting, authentication packages and production suitability remain undecided.

## Stage 0 research

Research snapshot dated 2026-12-18. Linked project documentation and vendor pages were consulted. NestJS, CodeMirror and Jitsi use upstream repositories after guide access failed. These are candidates. No dependency was installed or benchmarked. Version-specific compatibility, maintenance health, licensing and plan eligibility remain unverified unless explicitly stated. Apply the [admission checklist](DEPENDENCY_POLICY.md) to every finalist before adoption.

## Application and data

| Candidates | Recommendation and trade-off | Deciding experiment |
| --- | --- | --- |
| [React](https://react.dev/learn) with [Vite](https://vite.dev/guide/) or [Next.js](https://nextjs.org/docs), [TypeScript](https://www.typescriptlang.org/docs/) | Prefer strict TS and static client for a media-heavy room. Next adds server rendering useful for public pages but introduces cache and deployment choices. Types require runtime validation | Compare cold startup, low-memory tab recovery, PWA upgrade and accidental caching of private responses |
| [Fastify](https://fastify.dev/docs/latest/), [NestJS](https://github.com/nestjs/nest), [Go](https://go.dev/doc/) | Prefer a small schema-driven Fastify API. Nest offers structure with more framework coupling. Go adds a second toolchain and contract boundary | Compare resident memory, p95 admission, event-loop delays and malformed requests under reconnect bursts. Consider Go only for measured bottlenecks |
| [PostgreSQL](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) with [Drizzle](https://orm.drizzle.team/docs/overview), [Prisma](https://www.prisma.io/docs/orm) or [Kysely](https://kysely.dev/) | Prefer transactional SQL with Drizzle for schema visibility. Kysely favors explicit query control. Prisma offers a generated client with extra generation and migration workflow | Inspect SQL, query plans, clean rebuild, rollback and pooled tenant context. Test with non-owner roles because owners can bypass row policies |
| [Better Auth](https://www.better-auth.com/docs/introduction), [Supabase Auth](https://supabase.com/docs/guides/auth) or organization OIDC federation | Evaluate self-managed sessions first for portability. Managed identity reduces operations but ties recovery and export to provider behavior. Federation adds issuer trust | Test passkey recovery, provider linking, revocation latency, email costs and account migration without identity collisions |
| [Yjs](https://docs.yjs.dev/), [Automerge](https://automerge.org/docs/) or server sequencing | Try Yjs for text bindings, Automerge for structured diagrams. Ordered server edits simplify authorization but complicate offline merging | Compare convergence, snapshot growth, stale writer denial and mobile memory after partition |
| [Monaco](https://microsoft.github.io/monaco-editor/) or [CodeMirror 6](https://github.com/codemirror/dev) | Trial CodeMirror for modular mobile editing and Monaco for richer desktop language tooling. Keep snapshots editor-neutral | Measure worker load, bundle bytes, IME, screen readers, touch selection and collaborative undo |

## Media

| Candidate | Operational and migration implications | Test before selection |
| --- | --- | --- |
| [LiveKit](https://github.com/livekit/livekit) | Room SDK and self-host option reduce integration work. SDK grants and events still bind the client | Token revocation, subscription caps, managed to local parity |
| [Cloudflare Realtime SFU](https://developers.cloudflare.com/realtime/sfu/platform/limits/) | Direct track control needs custom admission, session mapping and cleanup. Metered overage blocks uncontrolled use | Partial batch failure, reconnect churn, actual billed relay traffic |
| [mediasoup](https://mediasoup.org/documentation/) | More routing control with native worker, signaling and operations burden | ARM build, worker saturation and recovery after worker loss |
| [Jitsi](https://github.com/jitsi/jitsi-meet) | Integrated conferencing accelerates comparison but custom permissions and original interface may require substantial integration | Reject if panel isolation or accessible mode controls require a fragile fork |

Use [ADR 0002](decisions/ADR-0002-media-strategy.md) and [cost gates](../infrastructure/COST_ANALYSIS.md). Compare browsers with the same devices, codecs and subscription policy. [Stage 2.4](decisions/ADR-0009-media-pilot.md) compares deployment and authority trade-offs for LiveKit, mediasoup and Janus with coturn as a separate relay candidate.

## Local intelligence

- Compare [Whisper](https://github.com/openai/whisper) offline reference with [Faster-Whisper](https://github.com/SYSTRAN/faster-whisper) for CPU transcription. Verify ARM wheels and quantization accuracy. Neither reference establishes browser streaming performance. Test language detection separately on short mixed phrases and silence. Prefer participant track identity over voice biometrics and label shared microphones uncertain.
- Trial [Transformers.js](https://huggingface.co/docs/transformers.js/) pipelines versus direct [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/) sessions. Pipelines reduce glue code. Direct sessions expose scheduling and tensor costs. Measure downloads, peak memory, unsupported operators, offline reuse and GPU loss.
- Feature-detect [browser translation](https://developer.chrome.com/docs/ai/translator-api) per language pair. Compare [IndicTrans2](https://github.com/AI4Bharat/IndicTrans2) on held-out Indian language text. Check weight terms and compute separately. Keep original captions when a pair fails.
- Evaluate [local speech synthesis](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService) per installed voice. Require offline verification before local labeling. Compare intelligibility, pronunciation and lag independently of translation. Return text when no approved voice exists.
- Prototype [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer/web_js) on sampled local frames in [workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API). Compare [WebGPU](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API) with [WebAssembly](https://developer.mozilla.org/en-US/docs/WebAssembly) CPU fallback. Workers reduce UI contention but consume memory. Test false triggers, thermal throttling and audio gaps. Disable effects first.

See [test tool comparison](../engineering/TESTING_STRATEGY.md) and [hosting choices](../infrastructure/DEPLOYMENT_OPTIONS.md).

## Selection constraints from Stage 0.1

Use one editor and one synchronization strategy for the first comparison against server-ordered edits. Require a demonstrated gap before shipping multiple engines. Reject offline updates from revoked writers before merging and test document rollback without restoring old permissions. Keep authentication recovery and security patch ownership explicit before favoring self-hosting. Compare the API and ORM candidates against a minimal validated request and parameterized SQL baseline.

Treat model downloads as a separate cost and privacy decision. Measure a cold start and a concurrent call on the same device. Reject a local processing label if content leaves the device during any fallback. Disable unsupported features and retain manual controls.

## Stage 1 outcome

Selected React and Vite for browser rendering, Fastify for the modular API and a dependency-free literal health schema. A single loopback origin avoids a proxy and cross-origin policy exceptions. The [runtime decision](decisions/ADR-0003-workspace-and-runtime.md) records the Node, pnpm, TypeScript, Biome and test runner choices. The [application decision](decisions/ADR-0004-frontend-and-backend.md) records costs, alternatives and reversal criteria. See the [inventory](../engineering/DEPENDENCY_INVENTORY.md) for package-level evidence. The earlier provider, database, identity, editor and media comparisons remain proposals.
