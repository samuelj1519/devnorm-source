# Design principles

DevNorm helps coding agents complete a task within the authority and risk the user accepts. Judge a change by what the user can do afterwards, how often the first implementation works, and how quickly a mistake becomes visible. Where those outcomes are equal, reduce waiting, intervention and maintenance.

The [development standard](../../standard/README.md) defines the current requirements. This document explains how to decide whether they still serve their purpose.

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

Ask what specific outcome would worsen if a rule or instruction disappeared. When models, tools or host behavior change, compare the current approach, a simpler variant and the proposed change. Replay the original failure and use unfamiliar work to test generalization. Keep permissions, expected results and checks comparable. Count failed attempts and recovery time.

For example, a host that reliably restores active decisions might let maintainers remove repeated handoff text. Try an explicit change of direction, a question without a change, a new restriction and an unresolved operation. If any responsibility disappears, restore the earlier guidance and investigate where the handoff failed.

Document the scope, evidence, conditions for reversal and the person responsible for the decision. See [architecture and verification](design-and-verification.md), [first implementation](design-decisions-and-first-implementation.md) and the [quality standard](../../standard/3-quality.md).
