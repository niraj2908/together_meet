# Dependency inventory

The [3A-R1 counter trial](../reports/STAGE_03_A_R1_AUTHORITY_AND_BURST.md) used the existing Python 3.14.7 standard library and Darwin kernel timestamps. Optional test tooling only. No package install, media binary, application import or new CI runtime requirement.

## Stage 3A · reviewed only, 2026-12-30

No new dependency or lockfile change. [mediasoup 3.40.0](https://registry.npmjs.org/mediasoup/3.40.0), maintained by ibc and jmillan, provides a native SFU. Browser peer connections alone cannot implement that role. [Release](https://github.com/versatica/mediasoup/releases/tag/3.40.0) dated 23 December, ISC with copyright and permission notice retention. The manifest requires Node ≥22.12, satisfied by 26.15.1. Reviewed npm gitHead `a6e8a3b14a4368fee3fc6a119e56a9aa9f77d8f8`, 1,139,288-byte tarball verified in memory against registry SHA-512 `jZpMM1dg3bn0D+igdyC6oALRvn3UvGiyiuXgQ0acoEzqMV7i7CwrooDTCJH2R2RwmQt4HYzpQhhMD02+Il+ZXw==`. Attestation listed, signature not independently verified.

Registry range resolution at review time yielded six direct and six further packages, 18,805,262 B total unpacked, no optional/peer edges. Only the root announced an install script. [Postinstall](https://mediasoup.org/documentation/v3/mediasoup/installation/) may fetch a worker or compile locally. Scripts stayed disabled. The upstream Darwin ARM64 worker archive lists 3,586,768 B and SHA-256 `716e8b23aec11580359daf294ca44e9b3dce6d02d581321e0dc2731518b1036d`. No binary fetched. Native compatibility, signature, separate library notices, offline install and process costs remain unverified. No npm bulk advisory match on this indicative graph. The [published worker advisory](https://github.com/versatica/mediasoup/security/advisories/GHSA-prx9-f2m2-6236) lists a fix in 3.32.1. Repeat admission against a frozen graph before any install.

[coturn 4.19.2](https://github.com/coturn/coturn/releases/tag/4.19.2) is a separate uninstalled relay candidate. Preserve [license conditions](https://github.com/coturn/coturn/blob/4.19.2/LICENSE) and review linked libraries. [A prior availability issue](https://github.com/coturn/coturn/security/advisories/GHSA-847g-qmc6-6m4r) was fixed in 4.17.0. [Peer restrictions](https://github.com/coturn/coturn/blob/4.19.2/examples/etc/turnserver.conf#L725-L735) make a loopback relay an explicit lab exception. No exception was enabled. See the [safety stop](../reports/STAGE_03_A_MEDIA_PREFLIGHT.md).

## Stage 2.5E · 2026-12-29

The web workspace pins [qr 0.7.2](https://registry.npmjs.org/qr/0.7.2) from [Paul Miller](https://github.com/paulmillr/qr). Native canvas draws pixels but supplies no QR encoder. This ESM package requires Node ≥20.19, adds no transitive packages, peers or install hooks, and declares MIT OR Apache-2.0. Retain the [MIT notice](../../apps/web/public/qr-LICENSE.txt) with distributions. Registry unpacked size 539,239 bytes. Integrity pinned in the root lockfile. Only the encoder loads on explicit display. The decoder runs in the isolated test harness. Recheck maintenance, advisories and scanner interoperability before release.

## Stage 2.5C-2 · 2026-12-23

The API pins [@simplewebauthn/server 14.2.1](https://registry.npmjs.org/@simplewebauthn/server/14.2.1) by iamkale ([upstream](https://github.com/MasterKale/SimpleWebAuthn)), released December 15 following 14.2.0 on December 8. Node ≥22, tested on Node 26.15.1. Registry SHA-512 matched the lock. The server uses Node Web Crypto and pure JS dependencies. No native binary, install lifecycle, optional or peer dependency in this graph. Its transitive X.509 declarations use [Node Web Crypto aliases](../../apps/api/src/webcrypto.d.ts) to keep the API free of DOM globals.

Ten direct dependencies, 24 descendants in total. The 25 installed packages declare 21 MIT, two 0BSD, one BSD-3-Clause and one Apache-2.0 license. Commercial use requires preserving applicable notices and terms. Registry unpacked size for the top package was 893,329 B. Files in the installed graph occupied 7,475,200 B including shared files. No cold-store or isolated memory measurement. Scripts disabled, frozen offline installation passed, registry audit reported zero advisories. The prior [certificate chain advisory](https://github.com/MasterKale/SimpleWebAuthn/security/advisories/GHSA-6hxq-p678-4hr2) predates the pin. Keep attestation disabled and review advisories before each upgrade.

Load the verifier only for a submitted trial proof. The browser uses native JSON conversion with no additional package or external destination. [ADR-0007](../architecture/decisions/ADR-0007-authentication-strategy.md) records alternatives. A replacement must verify stored COSE keys, flags and counters against the same signed fixture and browser suite or require re-enrollment.

## Stage 2.5C-1 · 2026-12-23

The API pins [jose 6.3.1](https://registry.npmjs.org/jose/6.3.1) by [panva](https://github.com/panva/jose), released December 8 following 6.3.0 on December 5. MIT permits commercial redistribution with copyright and license notices. Registry metadata and lockfile SHA-512 match. Zero descendants, optional packages, native binaries or install hooks. Scripts remain disabled. The lockfile audit reported zero advisories. Registry unpacked size 226,092 B, installed package allocation 416 KiB locally. Frozen offline install passed. No separate cold installation or isolated memory benchmark.

Node Web Crypto alone would require maintaining JWT validation and JWKS selection. [ADR-0007](../architecture/decisions/ADR-0007-authentication-strategy.md) compares replacement clients. Keep jose server-only. Google key resolution uses a pinned HTTPS destination and bounded responses. The synthetic suite supplies its own keys in memory. Reject login when verification is unavailable.

## Stage 2.1 additions · 2026-12-18

The API needs a PostgreSQL wire client with explicit transaction ownership. Node core has no equivalent client. Replacing pg would require a new adapter and rerunning [the same safety tests](TESTING_STRATEGY.md). Registry stable tags, publication history, integrity fields and local manifests were checked before the trial.

| API pin | Registry and maintainer | Review |
| --- | --- | --- |
| [pg 8.23.1](https://registry.npmjs.org/pg/8.23.1) | Sep 30, brianc, [node-postgres](https://github.com/brianc/node-postgres). Earlier 8.21.0, 8.22.0, 8.23.0 | MIT. JavaScript driver, five direct dependencies and one optional dependency. 13 unique descendants including shared split2, excluding the peer edge back to pg |
| [@types/pg 8.23.1](https://registry.npmjs.org/@types/pg/8.23.1) | Aug 17, types, [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/pg). Earlier 8.20.4, 8.21.0, 8.23.0 | MIT. Development only. Three direct packages and 10 unique descendants including existing Node types. Strict TypeScript 7.0.2 passed |

Counted across the resolved graph including deduplicated edges. The driver depends on pg-connection-string, pg-pool, pg-protocol, pg-types and pgpass. The optional pg-cloudflare package resolved. The optional native peer pg-native is absent. pg-types brings pg-int8, postgres-array, postgres-bytea, postgres-date and postgres-interval with xtend. pgpass reuses split2. Declarations use @types/node, pg-protocol and pg-types. MIT applies to new resolutions except ISC for pg-int8. Keep license and copyright notices for commercial redistribution. No hosted component or recurring fee.

The driver declares Node ≥16. [Upstream](https://node-postgres.com/) lists 18, 20, 22 and 24. The local ARM64 trial provides compatibility evidence for the workspace Node 26.15.1 pin only. The browser output was unchanged. All 144 registry entries include SHA-512 integrity, up 14. Both direct hashes matched registry metadata. No install hooks found in 90 installed package manifests. Lifecycle scripts remain disabled. Frozen installation replayed successfully and `pnpm audit --json` reported zero known advisories. This excludes PostgreSQL itself and cannot detect undisclosed issues. The [source build](DATABASE_DEVELOPMENT.md) is local tooling under the [PostgreSQL License](https://www.postgresql.org/about/licence/).

## Stage 1 baseline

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

### Stage 1 admission evidence and limits

- All nine direct dependencies worked with the selected runtime. React ran in Chrome. The remaining tools and Fastify run locally on Node or native binaries. TypeScript, Biome, Rolldown and Lightning CSS binaries were ARM64. Linux CI and other browser engines remain unverified.
- No preinstall, install or postinstall commands found across the 76 installed dependency manifests. Scripts remain disabled. All 130 registry resolutions carry SHA-512 integrity. Review optional binaries on their target platforms before release. No content processor, remote font or paid runtime is included. Registry installs and advisory requests disclose package metadata. The frozen replay reused local packages offline.
- `pnpm audit --json` reported zero known matches across the lock, including all direct packages. A separate [GitHub advisory query](https://api.github.com/advisories?ecosystem=npm&affects=pnpm%4011.29.1) returned no matches for the pnpm pin. Scope excludes runtime and action internals, future disclosures and upstream compromise. Recheck before every upgrade.
- Direct licenses permit commercial use subject to their terms. Preserve copyright, license, attribution and applicable notices. Installed dependencies also include ISC, BSD-3-Clause and MPL-2.0, including Lightning CSS tooling. Check corresponding source obligations before redistributing MPL-covered files. No license has been granted for this project. Complete the artifact notice and rights review before distribution.
- CI uses the reviewed tag commits for [checkout v7.0.1](https://github.com/actions/checkout/tree/3d3c42e5aac5ba805825da76410c181273ba90b1), [setup-node v7.2.0](https://github.com/actions/setup-node/tree/8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce) and [pnpm/action-setup v6.1.1](https://github.com/pnpm/action-setup/tree/73e46992e05b19abd31f2f3c20e0e7370d762115). Action manifests were checked for inputs and runtime. Bundled action source has not been independently audited.
