# ADR 0003 · Workspace and runtime

Implemented locally 2026-12-18. Pending review by Niraj Kumar Singh.

## Context and decision

One M1 with 8 GiB and limited storage must support both apps without a global toolchain change. The [Node schedule](https://nodejs.org/en/about/previous-releases) and [release index](https://nodejs.org/dist/index.json) showed 22.24.0, 24.24.0 and 26.15.1 as patched LTS candidates. Choose [26.15.1](https://nodejs.org/en/blog/release/v26.15.1), the active LTS line with the longest remaining runway. It preserves the installed major, runs erasable TypeScript directly and satisfies [Vite's engine floor](https://vite.dev/guide/) and [Fastify's LTS policy](https://fastify.dev/docs/latest/Reference/LTS/). The installed 26.0.0 predates the LTS patches. Avoid the 27 alpha. Keep 24 as a fallback requiring retesting.

Pin Node exactly in engines and .nvmrc. Use pnpm 11.29.1 via packageManager, one workspace lock and a repository-local store. This line runs under Node without the native bootstrap postinstall of [pnpm 12](https://pnpm.io/installation). The installed pnpm 10.18.0 predates later fixes. Recheck support and advisories on upgrades. Keep a 24-hour release-age floor, disabled install scripts and frozen installs. This can delay an emergency fix. Review evidence and write down any future exception.

Use strict TypeScript with platform-specific libraries, Biome for lint and formatting, and Node tests with one worker. Biome trades the ESLint plugin ecosystem and Prettier's broader file coverage for one tool. No transform runner or task graph is needed. Test and development imports use the source condition. Builds compile the contracts first and rewrite relative TS extensions for Node.

## Evidence and reversal

The [local replay](../../reports/STAGE_01_FOUNDATION.md) installed 76 packages offline in about 0.8 s and reproduced nine files byte for byte. No additional spend. CI still needs a Linux run. Reconsider the runner when real component fixtures need a DOM or transform pipeline. Consider task caching only after measuring repeated slow builds. Review runtime security patches promptly and update both pins together. Roll back incompatible upgrades by reinstating the last reviewed manifests, pins and lock together and repeating frozen checks.
