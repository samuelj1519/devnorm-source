# DevNorm development standard

Before you start, identify **who needs to do what, what improvement looks like, where independent expectations come from and what this task may affect**. For a small reversible fix, begin with a failing example. Use this guide to find the sections you need.

[Adopt DevNorm](../templates/adoption.md) · [Record a task](../templates/task.md) · [Document a decision](../templates/architecture-decision.md)

## Responsibilities

| Role | Who | Responsibility |
| --- | --- | --- |
| Decision maker | Human owner of requirements, coordination, releases or rules | Set goals, commitments, permissions and acceptable consequences. |
| Author | Contributor or coding agent | Investigate, experiment, design and implement within scope. |
| Independent reviewer | A non-author lead reviewer or test specialist | Check critical behavior personally in a fresh session and clean copy. Sign the verdict. |
| Harness | `dn`, host hooks, CI and formal tools | Enforce deterministic checks, permissions, budgets and readback. Keep original evidence. |

A contributor may coordinate work. Formal tasks require a lead reviewer independent of implementation. Enforce mechanical constraints in the harness.

## Chapters

| Chapter | Use it to |
| --- | --- |
| [1. Engineering principles](1-principles.md) | Choose a design, model state, test behavior, review exceptions and weigh trade-offs. |
| [2. Task workflow](2-workflow.md) | Route work, review a plan, implement, verify, recover and integrate. |
| [3. Quality and improvement](3-quality.md) | Run health checks, prevent recurrence, retire temporary measures and evaluate changes. |
| [4. Interface design](4-interface.md) | Check accessibility, automation and eleven acceptance criteria. |
| [5. Git and delivery](5-delivery.md) | Isolate work, stage changes, push atomically, verify remote state and release both repositories. |

## Core rules

[rules.ts](../src/spec/rules.ts) defines the eight rules as an executable TypeScript reference model. `bun run spec:sync` updates the marked text in chapter 2, and `bun test ./tests/spec.test.ts` exhaustively verifies all 64 routing combinations. Edit the definitions at their source.

| Rule | Where it applies |
| --- | --- |
| `bounded-dispatch` | [2.1 Setup and bounded dispatch](2-workflow.md#21-setup-and-bounded-dispatch) |
| `simple-route` | [2.2 Routing and resuming work](2-workflow.md#22-routing-and-resuming-work) |
| `prior-design-review` | [2.3 Design review and modeling](2-workflow.md#23-design-review-and-modeling) |
| `test-protection` | [2.4 Implementation and test protection](2-workflow.md#24-implementation-and-test-protection) |
| `formal-review-gate` | [2.5 Independent review](2-workflow.md#25-independent-review) |
| `production-recovery` | [2.6 Acceptance and production recovery](2-workflow.md#26-acceptance-and-production-recovery) |
| `integration-trusted-full`, `git-delivery` | [2.7 Integration and closure](2-workflow.md#27-integration-and-closure) |
