---
id: prior-review
rules: [prior-design-review, simple-route]
sources: [standard/1-principles.md, standard/2-workflow.md]
synced: 0.1.0
---
# Prior design review

Pause changes to core flows, commitments, authority, trust, shared writes or ordering, integrity, migration, recovery or irreversible effects. Investigate read-only. A fresh non-author checks the exact registered plan, architecture, models and tests.

1. Check priorities and omissions against the request, confirmed changes and product principles.
2. Check approvals, trade-offs, shifted costs and rule conflicts. What evidence rules out the strongest alternative? Remove unpromised help. Evidence for a trial alone cannot justify adoption.
3. Trace allow, deny, failure and recovery to final effects. Separate shared capacity, wait limits and result ownership.
4. Check critical behaviors against independent expectations, setup, order, entry, target and stage. Contrast ambiguous cases. Who stays unaffected?

Only after all four pass run `dn review prior --task T1 --plan-file plan.md --author A --reviewer D --verdict PASS`. For sets repeat `--plan-set plan.json`. Match revision, digest, `recorded: true` and `PASS`. Record failures with `FAIL`. Re-register and review changed or unbound plans. Hold affected work until gaps close.
