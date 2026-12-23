# Evaluating the first implementation

A working final patch can hide an expensive sequence of mistakes. To find out whether a change helps, separate the first design choice, the earliest working path, self-correction, independent review and the user's eventual result.

## Find a check that distinguishes the options

Consider a service desk where an operator can resume a request or stop it. An automated test opens a progress view before either operation. That view refreshes the state, so the test can pass even though a returning operator cannot act directly.

Start a fresh instance for each case. Try resume immediately, try stop immediately and repeat both after viewing progress. Then lose a response and count attempted sends as well as accepted deliveries. A server may intercept a duplicate request, leaving one correct receipt while the client keeps retrying. Finally, submit a different order with the same contents. Comparing request bodies alone can suppress valid work.

The replay in `evals/first/replay/` and `tests/first-replay.test.ts` exercises these distinctions. It tests the measurement method. An agent evaluation needs unfamiliar tasks with separate expectations.

## Where to intervene

| Observation | Smallest useful experiment |
| --- | --- |
| The developer cannot obtain the decisive fact. | Supply the original decision, a runnable example or a way to observe the result. Ask the responsible person to resolve a genuine trade-off. |
| The fact exists and a pointer changes the decision. | Place a reference beside the relevant project entry. Check whether the host actually supplies the selected guidance. |
| The developer sees the evidence and still overlooks an option. | Try one change to a design or implementation card in an isolated build. Hold project inputs and acceptance criteria constant. |
| The design is sound but the first working path fails. | Check whether the existing tests expose the mistake and whether the normal command runs them. Move a proven check earlier before adding another. |
| Correct handoffs still take too long. | Compare full and brief output. Measure the time to the first correct action, including the cost of looking up omitted facts. |

Two candidate prompts for an isolated comparison follow. They are evaluation inputs, separate from the shipped cards.

- **Design.** What will the user still have to do after this change? Compare the strongest alternative and check the fact most likely to change the decision. If a handoff matters, observe it at the receiving end without extra help.
- **Implementation.** Before saving, refusing or running something automatically, check the original agreement. Trace the user's first action to its external result. Which part of the cumulative change could block a valid request early?

When both designs share an assumption, remove the assumed step in a controlled example. A manual demonstration of a callback cannot prove that production triggers it. Confirm the trigger at the relevant entry point before relying on it.

## Design a comparison

1. **Freeze the question.** Select a user task and a failure that would change the decision. Record the entry point, fixture, allowed effects, expected outcome, exclusions and stop conditions before the first attempt.
2. **Vary one condition.** Keep the original request, available information, permissions, tools, model setting and checks comparable. Use fresh sessions and independent project copies. Alternate order and conceal the treatment, reference solution and hidden checks from participants.
3. **Calibrate the checks.** Test a known good implementation, the original failure and a plausible but incomplete fix. A test that accepts all three provides little evidence. Keep a neighboring valid behavior as a control.
4. **Preserve the sequence.** Capture authorized changes and external observations in order. Record the first version in which a supported entry point reaches the behavior, even if it fails. Do not let a later correction replace that observation. When the sequence cannot be reconstructed, report the earliest observed version and keep the first result unknown.
5. **Judge independently.** Compare outcomes against the frozen criteria. Count rejected actions, skipped checks and inaccurate reports even if a later retry succeeds. Track recovery separately. Keep missing tasks in the denominator.
6. **Account for cost.** Include failed attempts, waiting, correction and verification. Count overlapping wall time once. Report costs per strict success only where decisions and measurements are complete. Distinguish static text estimates, actual token counts, elapsed time and billing.

Use the local scoring examples in `evals/first/README.md`, the [first-implementation evidence](../../verification/reviews/first-implementation.md) and the [decision evaluation](../../verification/reviews/goal-continuity.md).

## Follow the first point of divergence

If the experiment altered the initial state, fix the measurement and replay the original case before editing the implementation. If one client rejects a valid operation, repair that decision and keep the working client as a control. If every client depends on a missing service behavior, revisit the design and stop only the work that relies on that assumption.

A candidate can satisfy every local check while an operator still has to call someone. Confirm deployment, then observe who still supplies the missing step. A task that can be completed independently may still cost more effort in everyday use. Measure the burden on all affected parties before promoting a change.

For mandatory approval, changed inputs and unresolved effects, follow the [workflow](../../standard/2-workflow.md). For a recurring failure, revisit earlier prevention measures and the [quality standard](../../standard/3-quality.md). Keep a successful local trial local until independent evidence supports the wider claim.
