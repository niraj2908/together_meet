# Stage 2.2C-2 · Authentication and account design

19 December 2026 · `main` at `a52767e` · Apple M1 with 8 GB unified memory · Node 26.15.1, pnpm 11.29.1, PostgreSQL 18.7, Chrome 159.0.8154.108. The GitHub Foundation checks succeeded on the baseline push. The local changes await human review and hosted execution. No Git writes, additional dependencies or expenditure.

## Visual review

The prior sign-in page needed 750 px at 1280×720. Registration reached 727 px at 320×650. Tight tracking, the separate theme button position and oversized illustration competed with the form. The settings page used lengthy timestamps, and the unverified address shared a success treatment.

The [design system](../design/DESIGN_SYSTEM.md) aligns the mark and theme switch, gives the coast and conversation more breathing room and separates unverified email from successful authentication. The revised pages fit both measured viewports. Validation at 1280×720 moved the submit button 0 px in the invalid-email check. After inspection we adjusted the space below password guidance and around session times. A failed Escape restoration check exposed a missing trigger focus on programmatic activation. The corrected dialog establishes its origin before opening and passed the rerun.

Password feedback stays local. Session times expand to exact timestamps. A single sample on each existing list read drives approximate relative time. Refreshing settings never renews a session. A local clock discrepancy or stale display can make a label inaccurate between reads. Server checks and the 30-minute idle and 12-hour absolute cutoffs are unchanged. Review how to explain impending expiry before longer workflows. No API, migration, privilege, cookie, password hashing or CSRF changes.

## Local verification

| Check | Result |
| --- | --- |
| Frozen installation | Reused the existing workspace and lockfile |
| `pnpm check` | TypeScript, Biome lint and formatting, 41 unit tests, 2 loopback tests, production contracts, API and web build passed |
| [New regressions](../../tests/presentation.test.ts) | Five tests cover Unicode feedback, replacement and confirmation errors, minute boundaries, clock skew and light/dark token contrast |
| `pnpm test:db` | 28 passed including the parent in 5.25 s. Verified all six migrations and restricted roles before and after. The isolated trial exercised revocation, password races, meeting denial and 12 final-seat contests |
| Combined | 71 passed, zero failed or skipped. The previous 66 are historical |
| Browser | Two isolated cookie stores signed into one synthetic account. Checked invalid registration, local rules, signup, wrong and correct login, restoration, ordinary logout, theme, reveal, refresh, exact times, cancellation, individual and bulk sign-out, password mismatch, replacement, forced sign-out, old credential denial, new sign-in, global logout and back navigation |
| Failure handling | Offline recovery and a real outage of the disposable cluster cleared protected settings. Retry succeeded after restart. No external page requests, script errors or query-string submissions observed in the final flow |
| Accessibility | Tab sequence and focus-visible, Enter, native dialog name in the accessibility tree, Escape, trigger restoration, field associations, autocomplete purposes, reduced motion and forced colors checked. Token minima across themes were 6.00 to 1 for sampled non-button text and 3.54 to 1 for sampled required edges and focus. Estimated primary and danger action text minimum 5.66 to 1 with highlight and hover |
| Reflow | Checked 320×650, 360×800, 390×844, 768×1024, 1280×720 and 1440×900, landscape, a long synthetic email, 2× page scale, 640×360 at device scale 2 and a 320×330 shortened dialog viewport. No horizontal overflow observed. Short views allow vertical scrolling |

### Local evidence

The in-app browser connection failed during initialization. The existing installed Chrome ran through a temporary adaptation of the local review harness. The 15 PNGs in ignored `.cache/design-review/` use only synthetic identities and empty password inputs.

- `signin-light.png`, `signin-dark.png`, `signup-light.png`, `signup-dark.png` and `validation.png`
- `account-light.png`, `account-dark.png`, `security-light.png` and `security-dark.png`
- `password-dialog.png` and `confirmation-dialog.png`
- `mobile-signin.png`, `mobile-security.png`, `tablet.png` and `narrow.png`

## Delivery and resources

[1R baseline](STAGE_02_2C_1R_RESOURCE_EFFICIENCY.md) and final production files use Node `gzipSync` with each required static asset counted once. Actual Chrome traffic is a separate development measurement.

| Metric | Previous | Current |
| --- | ---: | ---: |
| Initial JS gzip, B | 72,728 | 73,759 |
| CSS gzip, B | 4,017 | 5,334 |
| Mark, coast and conversation SVG gzip combined, B | 3,337 | 3,443 |
| HTML gzip, B | 318 | 317 |
| Initial static total gzip, B | 80,400 | 82,853 |
| Deferred security / diagnostics gzip, B | 3,337 / 2,247 | 3,263 / 2,241 |
| Completed Chrome transfer with headers, B | 261,210 | 270,342 |
| Requests including one open development stream | 9 | 9 |
| Default app-managed persistent storage, B | 0 | 0 |

Entry JavaScript increased 1.42% and initial static gzip 3.05%. Shared controls, validation, icons, responsive and interaction styling account for most of the change. Neither lazy view was fetched on initial sign-in. Production output checks found no server-only, local configuration or credential markers. There were no Web Storage entries, IndexedDB databases, Cache Storage entries or readable cookies in the initial sample. Session cookies remain HttpOnly.

A simulated 4× CPU slowdown with 180 ms latency and 150,000 B/s throughput exercised registration through lazy settings in 1.52 s including automation waits. The entry was already loaded. This single sample cannot establish device speed. [Budgets](../engineering/PERFORMANCE_BUDGETS.md) were met in local measurements. Production wire performance is unmeasured.

The [operation checks](../engineering/RESOURCE_STRATEGY.md) passed. Internal free space was 16,455,416 KiB before and 13,754,424 KiB at handoff. The checkout grew from 1,073,184 to 1,076,764 KiB allocated, including 3,528 KiB of screenshots. Volume-wide changes also reflect other activity. The stopped 66,200 KiB trial, run-owned profiles, two baseline captures and temporary script were removed after verification. No development cluster or existing evidence was changed.

## Remaining review

- **High for public deployment.** Existing loopback transport, trusted issuer and unverified email limitations remain. This milestone grants no production approval.
- **Medium verification gap.** Test real phone keyboards, desktop browser zoom controls, screen readers, password managers, Indic glyph fallback, other browser engines and physical low-end hardware. Chrome simulation and sampled contrast checks cannot certify WCAG conformance.
- **Human decision.** Review visual identity and interactions. Meeting creation and subsequent functionality remain outside this change.

## Manual staging inventory

16 paths, 12 modified and four new. Keep screenshots, builds, databases and local configuration ignored.

```text
PROGRESS.md
README.md
apps/web/src/account-ui.tsx
apps/web/src/account.css
apps/web/src/account.tsx
apps/web/src/coast.svg
apps/web/src/mark.svg
apps/web/src/presentation.ts
apps/web/src/security.css
apps/web/src/security.tsx
docs/design/ACCESSIBILITY.md
docs/design/DESIGN_PRINCIPLES.md
docs/design/DESIGN_SYSTEM.md
docs/engineering/PERFORMANCE_BUDGETS.md
docs/reports/STAGE_02_2C_2_DESIGN_SYSTEM.md
tests/presentation.test.ts
```

Suggested human commit · `feat(web): establish accessible design system and refine authentication experience`
