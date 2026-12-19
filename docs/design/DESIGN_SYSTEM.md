# Together Meet account design system

[Account styles](../../apps/web/src/account.css) define the shared theme. [Security styles](../../apps/web/src/security.css) adapt it for settings and dialogs. Reuse these foundations for an equivalent interaction. Keep the [product principles](DESIGN_PRINCIPLES.md) and [accessibility checks](ACCESSIBILITY.md) alongside visual review.

## Foundations

| Purpose | Tokens and behavior |
| --- | --- |
| Surfaces | `--paper` is warm porcelain or graphite. `--field` separates inputs from the page. `--edge` identifies interactive boundaries and `--rule` separates content |
| Type | `--ink` for headings and entered text, `--hint` for context, `--small` for secondary copy, `--title` for responsive headings. Use system fonts with local Indic fallbacks, relaxed Indic line height, tabular time numerals and wrapping account addresses |
| Actions | `--ocean` with `--on-action` for primary controls, `--link` for navigation and `--focus` with `--ring` for keyboard focus. The dark palette reverses action contrast |
| Status | `--jade` on `--wash` indicates current or successful. `--amber` on `--sand` marks unverified email. `--alert` and `--danger` distinguish errors and destructive actions. Include text |
| Geometry | `--gap-xs` through `--gap-xl` span 0.25 to 2 rem. `--radius` groups fields and buttons, `--panel` rounds scenes and dialogs, `--round` shapes the theme button. `--target` is at least 44 px. `--control` is at least 48 px |
| Depth | `--icon` sizes simple 24-unit SVG paths with a 1.7-unit stroke. Tint enclosed shapes lightly and use `--glint` and `--shadow` sparingly. `--foreground` positions the conversation illustration inside an isolated coast. Modal dialogs use the browser top layer |
| Motion | `--feedback` is 130 ms and `--enter` is 190 ms with `--ease`. Keep press feedback small. Only pending work spins. Reduced motion removes movement. Focus, dismissal and requests never wait for animation |

## Layout

At wide widths the form occupies the left 49% and the coast fills the remainder. Use a flexible form column and intrinsic page height. At 860 px and below place the scene beneath the controls. Tighten spacing at 540 px, shorten the scene on short screens and omit it on short landscape screens. The 52 rem security column stacks its actions at 640 px and dialog actions at 420 px. Preserve natural overflow, safe-area insets and scroll inside dialogs. Keep the recognizable conversation illustration, local SVG mark and native typography. No external artwork, fonts or tracking.

## Interaction contracts

- [BrandBar, Icon, Feedback and PasswordField](../../apps/web/src/account-ui.tsx) share theme names, field help and accessible controls. Theme starts with system preference and changes in memory. Icons are decorative. Label every icon-only button. Keep current and new password autocomplete purposes distinct. Leave paste enabled and keep entered values in native inputs.
- [Account](../../apps/web/src/account.tsx) reserves validation space and focuses the invalid field. The [presentation helpers](../../apps/web/src/presentation.ts) use the established password policy. Show remaining normalized characters, policy rejection or confirmation. A passing rule check says nothing about password strength or account existence.
- [Account security](../../apps/web/src/security.tsx) shows the current browser first. A native disclosure exposes exact local times. Relative minutes use a single sample per successful list read. Fall back to exact times when the local clock conflicts with the server. Never infer identity or authorize from the clock.
- Native modal dialogs explain consequences and initially focus the current password. Cancel and Escape restore the trigger when idle. Recheck authority server-side, prevent repeat submissions and discard fields on close. Recover from missing rows with a fresh list. Remove protected data on invalidation.

Check the [measurement targets](../engineering/PERFORMANCE_BUDGETS.md) before adding assets or effects. The [stage report](../reports/STAGE_02_2C_2_DESIGN_SYSTEM.md) records tested screens and limitations.
