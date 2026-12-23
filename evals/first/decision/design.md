---
id: design
rules: [prior-design-review, test-protection]
sources: [standard/1-principles.md, standard/2-workflow.md]
synced: 0.1.0
---
# Design

Trace the request and confirmed changes to the recipient. Keep priorities and forbidden effects. Pin setup, order, real entry, independent expectation, stage, target and checks for critical behavior.

- Trace rule precedence, IDs, facts, views, transitions, final writer, trust, isolation and recovery. If identical inputs require different actions, stay read-only. Bind models by generation or differential tests.
- For major changes compare two viable designs including reuse at equal guarantees and lifetime cost. Before adding storage, a second decision maker, a dependency or a shared feature, try its promised output downstream or remove the addition. Use evidence to find what still fails. Keep safeguards.
- Register on the task branch with actual facts, e.g. `dn route --task "checkout" --core-product --task-id T1 --plan-file plan.md --target-ref refs/heads/main`. For sets or checks use `--plan-set plan.json`. For remote add `--remote origin`. Match taskId, routeRevision, planSha256 and `taskRoutePersisted=true`. Await required prior review.
