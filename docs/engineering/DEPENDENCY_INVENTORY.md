# Stage 1 dependency inventory

Reviewed 2026-12-18 against registry metadata, installed manifests, the lock and upstream projects. Dates are publication dates of the selected releases in UTC. Counts are unique descendants per direct package from `pnpm list -r --depth Infinity --json`, including peer links where reported. The first number includes optional platforms and the second counts paths installed on macOS ARM64. Counts overlap.

| Direct dependency | Published | Maintainer and upstream | License | Descendants | Purpose and alternative |
| --- | --- | --- | --- | --- | --- |
| react 19.3.1 | Oct 14 | [React team](https://github.com/react/react) | MIT | 0 / 0 | Browser state and lifecycle. Native DOM |
| react-dom 19.3.1 | Oct 14 | [React team](https://github.com/react/react) | MIT | 2 / 2 | Browser renderer. Replace together with React |
| fastify 5.12.10 | Dec 15 | [Fastify team](https://github.com/fastify/fastify) | MIT | 44 / 44 | Node HTTP, hooks and injection. Node HTTP directly |
| vite 8.4.4 | Dec 15 | [Vite team](https://github.com/vitejs/vite) | MIT | 42 / 16 | Browser builds, development watch and import analysis. Direct Rolldown with asset handling |
| typescript 7.0.2 | Jul 8 | [Microsoft](https://github.com/microsoft/TypeScript) | Apache-2.0 | 20 / 1 | Type checker and Node emit. JS with checked JSDoc loses TS syntax |
| @biomejs/biome 2.6.11 | Dec 12 | [Biome team](https://github.com/biomejs/biome) | MIT OR Apache-2.0 | 10 / 1 | Lint and format. ESLint plus Prettier |
| @types/node 26.6.12 | Dec 10 | [DefinitelyTyped contributors](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) | MIT | 1 / 1 | Server and test types. Revisit if Node bundles equivalent declarations |
| @types/react 19.3.4 | Dec 14 | [DefinitelyTyped contributors](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react) | MIT | 1 / 1 | JSX and hook types. Native DOM with a renderer change |
| @types/react-dom 19.3.0 | Sep 9 | [DefinitelyTyped contributors](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom) | MIT | 1 / 1 | Client root declarations. Replace with renderer |

Both applications consume the private `@together/contracts` workspace link, with no external dependencies. Only React and its renderer enter the web dependency graph from npm directly. Node 26.15.1 and [pnpm 11.29.1](https://github.com/pnpm/pnpm) are separate tool pins. pnpm's Dec 10 MIT package has no install hook. See [ADR 0003](../architecture/decisions/ADR-0003-workspace-and-runtime.md). Stable TypeScript 7.1.1 was absent and 7.1.2 was inside the one-day hold.

## Admission evidence and limits

- All nine direct dependencies worked with the selected runtime. React ran in Chrome. The remaining tools and Fastify run locally on Node or native binaries. TypeScript, Biome, Rolldown and Lightning CSS binaries were ARM64. Linux CI and other browser engines remain unverified.
- No preinstall, install or postinstall commands found across the 76 installed dependency manifests. Scripts remain disabled. All 130 registry resolutions carry SHA-512 integrity. Review optional binaries on their target platforms before release. No content processor, remote font or paid runtime is included. Registry installs and advisory requests disclose package metadata. The frozen replay reused local packages offline.
- `pnpm audit --json` reported zero known matches across the lock, including all direct packages. A separate [GitHub advisory query](https://api.github.com/advisories?ecosystem=npm&affects=pnpm%4011.29.1) returned no matches for the pnpm pin. Scope excludes runtime and action internals, future disclosures and upstream compromise. Recheck before every upgrade.
- Direct licenses permit commercial use subject to their terms. Preserve copyright, license, attribution and applicable notices. Installed dependencies also include ISC, BSD-3-Clause and MPL-2.0, including Lightning CSS tooling. Check corresponding source obligations before redistributing MPL-covered files. No license has been granted for this project. Complete the artifact notice and rights review before distribution.
- CI uses the reviewed tag commits for [checkout v7.0.1](https://github.com/actions/checkout/tree/3d3c42e5aac5ba805825da76410c181273ba90b1), [setup-node v7.2.0](https://github.com/actions/setup-node/tree/8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce) and [pnpm/action-setup v6.1.1](https://github.com/pnpm/action-setup/tree/73e46992e05b19abd31f2f3c20e0e7370d762115). Action manifests were checked for inputs and runtime. Bundled action source has not been independently audited.
