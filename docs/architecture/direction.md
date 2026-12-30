# Design principles

DevNorm helps agents and people do dependable work within the user's authority. Software engineering is the first fully supported field. The [standard](../../standard/README.md) separates shared principles, optional methods and engineering requirements.

## Maintaining DevNorm

Use these principles when deciding what belongs in the standard. They guide design without creating a checklist for every task.

- **Start with the goal.** Keep a rule when it improves the result, a necessary protection, continuity or the ability to verify work.
- **Leave room for judgment.** Let agents choose how to investigate, create, plan, collaborate, sequence and verify. They can combine, omit or strengthen optional steps. Preserve explicit instructions, permissions and applicable safeguards.
- **Check outcomes first.** Prefer evidence from the delivered result or observed behavior over prescribing reasoning or a sequence of tool calls.
- **Mark the strength of guidance.** Use MUST for obligations, SHOULD for adaptable recommendations and MAY for options. One failure or a workaround for today's model is weak evidence for a permanent rule.
- **Match safeguards to consequences.** Estimate difficulty separately. Investigating a hard question may be safe. A one-click release can require independent checks, authority and a recovery rehearsal.
- **Stay neutral.** Common guidance should survive a change of model, provider, host or tool. Resource selection and agent operation belong to the user and their chosen environment.
- **Minimize machinery.** Solve a demonstrated problem with the smallest useful concept. Wait for working examples before defining new domain structures.
- **Plan for removal.** State the scope and need for significant rules. Revisit them when capabilities change. Follow [exception and retirement controls](../../standard/3-quality.md#33-lasting-safeguards-and-temporary-measures).
- **Count the reader's costs.** Keep the default path short. Load specialist advice on demand. Compare context, reasoning effort, waiting, interruptions and rework on equivalent successful tasks.
- **Automate reliable checks.** Use inexpensive deterministic tests where they can detect actual mistakes. Leave interpretation, creativity and competing values to informed judgment.

## Start with the user's next action

Suppose a team has spent weeks designing a membership service so visitors can book without retyping their details. An existing form can prefill the same information. Test that path with a real booking, including a booking made on behalf of someone else. If it works and preserves privacy, prior design effort alone gives little reason to build a service. A contractual requirement for shared membership across venues could change that decision.

A proposed solution, a request to explore it and a commitment to deliver it carry different obligations. Preserve explicit deliverables, constraints and responsibilities through follow-up questions and handoffs. When someone with authority changes a decision, apply it to the affected scope. A narrower permission takes effect immediately.

## What a useful change should improve

| Capability | Evidence to look for |
| --- | --- |
| Keep the goal in view | After an interruption, the next person solves the original problem and honors later decisions. |
| Support a choice | Before investing, the agent finds a fact that distinguishes the options and checks whether existing behavior already suffices. |
| Expose a wrong assumption | A check at the receiving end detects a mistake shared by the design, implementation and self-test. |
| Correct course | A local error receives a local fix. A failed shared assumption stops dependent work until the design changes. |
| Protect delivery | The project rejects an unauthorized action or a stale candidate and can recover from a missing receipt without duplicating the effect. |
| Learn from recurrence | A repeated defect gains a check near its cause. A redundant instruction can be retired without losing protection. |

These are outcomes to evaluate over time. A spelling correction should still be a small change.

## Decide who carries the risk

The person responsible for an outcome chooses which consequences are acceptable and how much authority to delegate. The agent can investigate, challenge a premise and choose among authorized, reversible options. The project supplies examples, real entry points and checks. DevNorm records selected facts, enforces deterministic constraints and supports independent review. The host must enforce access restrictions on the underlying processes.

Compare viable designs at the same workload and time horizon. Account for the cost of a delay, the likelihood of recurrence, migration, recovery, false alarms and future maintenance. Name the affected party. A payment retry illustrates why the right scope can change.

| Conditions | First response | Reconsider when |
| --- | --- | --- |
| Duplicate charges may still be occurring | With authorization, pause the affected path, identify in-flight orders and assign responsibility for recovery. | The team can distinguish completed charges from unresolved attempts. |
| A retiring service has one writer and an atomic constraint | Reuse that constraint and replay failure and legitimate retry cases. | Retirement slips or another writer appears. |
| Several long-lived entry points can repeat the same effect | Share an operation identity at the final write and migrate one caller at a time. | An existing mechanism already covers every path or the migration creates a larger risk. |

A successful command can leave the actual outcome unknown. Read the result from the destination. Keep separate records of implementation, integration, deployment, user completion and benefit.

## Revisit the need for each rule

Start with a decision the user had to correct. What did the agent know then? Would shortening or removing an instruction help? Another model can expose a trade-off, but agreement alone tells us little about behavior.

Weigh the intended benefit against its cost. A question can uncover a constraint early or interrupt someone who already decided. Use the [evaluation standard](../../standard/3-quality.md#34-evaluate-changes-to-the-standard) to choose between existing evidence, a [single decision replay](../../evals/work-scope.md) and a broader comparison. Stop when more evidence is unlikely to change the decision. Watch for interruptions and rework in ordinary use.

For example, a host that reliably restores active decisions might let maintainers remove repeated handoff text. Try an explicit change of direction, a question without a change, a new restriction and an unresolved operation. If any responsibility disappears, restore the earlier guidance and investigate where the handoff failed.

Document the scope, evidence, conditions for reversal and the person responsible for the decision. See [architecture and verification](design-and-verification.md), [first implementation](design-decisions-and-first-implementation.md) and the [quality standard](../../standard/3-quality.md).
