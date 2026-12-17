# Development workflow

1. Confirm root, read [agent rules](../../AGENTS.md), inspect existing changes without modifying Git and select the authorized roadmap gate.
2. Map work to a feature ID, user journey and failure case. Record unresolved assumptions and write an ADR for significant trade-offs.
3. Define acceptance evidence before implementation. Reproduce defects with synthetic data and retain a failing regression case before repair.
4. Run focused checks then adjacent regressions within the [resource strategy](RESOURCE_STRATEGY.md). Record exact commands and unavailable checks. Review tracked diffs and untracked contents separately for secrets and accidental artifacts.
5. Update progress, milestone README and relevant decisions. Report severity, limitations, rollback and recommended Conventional Commit to the maintainer. Stop at the stage boundary.

A blocker prevents the stated gate. High denotes material privacy, safety, cost or reliability exposure. Medium requires mitigation before the affected pilot. Low covers minor documentation or process gaps.
