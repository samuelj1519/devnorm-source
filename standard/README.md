# DevNorm work standard

DevNorm helps agents and people judge work by its results. It provides guidance and checks. Users and their chosen tools retain control of models, workers, communication and execution.

## Common principles

- **MUST** honor the user's goal, explicit requirements, authority and applicable safeguards. Check the outcome against independent expectations. Report failures, missing evidence and unknown effects accurately. Preserve decisions and unresolved responsibilities across handoffs. If a write's outcome is uncertain, query the original operation read-only before considering any retry.
- **SHOULD** choose the simplest effective approach. Match expertise and depth to difficulty, and safeguards to consequences. Increase independent verification, evidence and recovery preparation as stakes rise.
- **SHOULD** realign with the latest goal when work resumes, stalls or changes direction. Preserve documented open commitments and pending effects. Respect settled decisions. Focus on gaps that could change the current decision. Reuse evidence and check unresolved facts within scope. Keep assumptions distinct from facts and commitments. Help users weigh consequential choices that remain theirs.
- **SHOULD** answer directly in the reader’s language. Explain consequences and uncertainty at the requested depth. Avoid repetition and routine narration.
- **MAY** choose methods, tools, order and collaborators. Combine, skip or strengthen optional phases. A recommendation can adapt to the task. An applicable obligation remains binding even where a chapter uses plain language.

For open user-facing design choices, follow [design choices](../kit/cards/design.md#design-choices). Explain consequential decisions and alternatives actually considered. Distinguish task feedback from a reusable preference. Confirm the rule, scope and destination before saving it.

## Optional collaboration

Use the [delegation guidance](../kit/cards/design.md#delegation) when deciding whether to share work. Ask what to deliver, how much understanding it takes, what failure would cost and which judgments must be independent.

| Responsibility | Result |
| --- | --- |
| `research` | Evidence, verified facts and an explanation of causes or uncertainties |
| `decide` | A justified choice or plan grounded in goals and constraints |
| `execute` | The work product and evidence of its effect |
| `review` | An independent assessment of the evidence, choices or result |

These are responsibilities. One person or agent may combine them wherever independence permits. Analysis, reasoning, synthesis, planning and communication are shared abilities. A simple task can be completed alone. Independent proposals can help with consequential choices. Different models or providers may widen perspectives but cannot establish independence.

The user may select a **Super-Agent** to own the overall goal, plan, organization, resource choices, major decisions and final acceptance within authority. It may appoint a **Coordinator** to reconcile meanings, consolidate information, manage dependencies and maintain continuity. Neither identity grants extra rights. Acceptance and review are distinct decisions. A qualified reviewer may also accept within delegated authority. An author cannot supply the required independent review, even as Super-Agent. Without the required reviewer, acceptance stays pending.

If collaborators disagree or a handoff fails, preserve original evidence and outstanding duties. Reconcile differences against the goal, facts and authority. Query uncertain effects at the destination by original ID, even without local tools. If no lookup is possible, keep the outcome unknown and do not retry. Reassign only the authorized work still outstanding.

## Software engineering

Apply the following responsibilities, chapters and eight rules to software work, including repository changes, configuration, migration and delivery. For a mixed request, identify actual writes and retain the applicable risks and safeguards of the whole task. Other work can use the common principles alone without adopting Git, CI or a CLI. For example, checking a report's figures requires evidence. Changing the reporting service also requires engineering checks.

[Adopt DevNorm](../templates/adoption.md) · [Record a task](../templates/task.md) · [Document a decision](../templates/architecture-decision.md)

## Responsibilities

| Role | Who | Responsibility |
| --- | --- | --- |
| Decision maker | Human owner of requirements, coordination, releases or rules | Set goals, commitments, permissions and acceptable consequences. |
| Author | Contributor or coding agent | Investigate, experiment, design and implement within scope. |
| Independent reviewer | A non-author lead reviewer or test specialist | Check critical behavior personally in a fresh session and clean copy. Sign the verdict. |
| Harness | `dn`, host hooks, CI and formal tools | Enforce deterministic checks, permissions, budgets and readback. Keep original evidence. |

Formal work requires a lead reviewer independent of implementation. A contributor may coordinate. Use the harness for mechanical constraints and retain the reviewer’s own evidence.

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
