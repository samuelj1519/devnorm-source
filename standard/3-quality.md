# 3. Quality and improvement

Periodically check what the architecture, verification and collaboration cost. For recurring failures, reconstruct the cause before evaluating whether a new measure can prevent another incident.

## 3.1 Project health checks

At each milestone or agreed interval the assigned owner runs `dn health run` or explicitly invokes `devnorm-health`. Reuse native checks through `healthCmds` in `.devnorm/config.json`. Select a few measures relevant to a pending decision.

| Area | Comparable observations |
| --- | --- |
| Structure and maintenance | Dependency direction and cycles, public interfaces, persistent objects, dead code, deprecated APIs, unused dependencies and stale docs |
| Test feedback | Changes in protected behavior, redundant and flaky cases, surviving mutations, quick check time, time to diagnose and verify a fix |
| Agent execution | Exploration before the first useful result, initial routing, repeated reads and checks, irrelevant output, out-of-scope attempts while waiting, recovery and rework |

Record the baseline, candidate, difference and explanation under a consistent definition. `dn health run` can exit 0 with `ok=true` when a report was generated. Inspect `status` and `uncovered`. Only `passed` means all configured checks passed. Mark absent tools or unrun checks `not_run`. Never substitute zero for missing coverage. Use complexity, duplication, mutation survival and possibly unused exports to locate issues. Approved constraints such as forbidden dependency direction can block changes directly.

**Optional follow-up.** Observe real use only to inform a specific open decision. Define in advance which result would change that decision. Keep the original owner and review point. Within scope, compare original operations with recipient outcomes. Include successes, failures, cancellations, retries and missing evidence. Sparse examples cannot establish frequency. Distinguish the first submitted version from the first implementation. A lack of complaints cannot establish benefit. Stop at the deadline or decision and carry forward open duties. Decide separately whether to improve the project or [share feedback](../kit/templates/CONTRIBUTING.md.tmpl).

Close a low-risk fix after rechecking it. Route rule, architecture and systemic changes through [chapter 2](2-workflow.md), then verify them in the original cycle. Keep the cycle open while milestone blockers remain.

## 3.2 Prevent repeat findings

1. **First finding.** Record the event, affected target, version, controlled example, owner and violated constraint in the project record. For instance, a later request must preserve a completed result. Consider existing checks before adding new ones. Register the work.
2. **Second finding.** Reuse the same class across cycles. Register prevention work. If automation is infeasible, document the reason, manual check and exit conditions. Missing registration or unresolved blockers prevent closure.
3. **Replay.** Reproduce the original case in isolation. Confirm rejection for the intended fault and acceptance of a valid neighbor. Link firsthand evidence before marking the finding resolved.

Use stable event IDs to distinguish duplicates from separate occurrences. Keep late reports and unknown scope linked to their original event. Recheck the measure for any applicable counterexample. Preserve earlier snapshots and conclusions.

For each target and measure revision, track registration, implementation, positive and negative verification and activation separately. Prior approval covers only the prior revision. At closure verify findings, remaining duties, cycle status and activation. Keep an owner and review point for open work. Carry it into a new cycle without blocking unrelated decisions. Attach relevant [health reports](../kit/docs/health.md#run-health-checks) to the task. The CLI runs configured checks and drafts feedback. The project maintains findings and closure decisions.

### Four questions before adding a default tool, gate or script

Keep changes with insufficient evidence in isolated trials. Include costs to people who leave optional features disabled.

1. What real fault can it detect? Which correct case demonstrates that it avoids false positives?
2. Can the compiler, linter, native runner or an existing check do the work?
3. Can it run reliably offline, in isolation and in parallel with pinned dependencies and reproducible results?
4. Do savings in investigation, waiting, rework and harm justify the runtime, maintenance and false alarms?

## 3.3 Lasting safeguards and temporary measures

Preserve goal checks, required prior review, independent review of formal work, acceptance at real entry points, architecture and test protections, signature requirements, atomic pushes and remote readback.

Retire temporary adaptations such as permission presets, write URL checks and external locks only after the host provides equivalent capability, repeated trials meet the agreed criteria and the decision maker explicitly approves. Follow [section 1.5](1-principles.md#15-thresholds-and-exceptions) for reduced frequency, relaxed gates and test retirement. Retain the original evidence and restoration procedure.

## 3.4 Evaluate changes to the standard

For a low-risk, reversible change to DevNorm guidance, ask what evidence would change the decision to try it locally. An observed problem and a plausible improvement with no apparent material downside can justify a trial. If uncertainty matters, test the smallest decision that distinguishes the alternatives. Use [ordinary project work](#31-project-health-checks) to check whether the benefit lasts. A replay can show a choice. Sustained execution needs evidence from actual use.

Use broader comparisons for significant changes to workflows, the harness or guidance, or to support a claim of general improvement. Compare the current path, a simpler variant and the proposal on representative tasks under constant project, runner, model, host and reasoning settings. Isolate sessions and hold out at least one unfamiliar task type during tuning. Keep all [required safeguards](#33-lasting-safeguards-and-temporary-measures), including when evaluating changes to permissions, verification or delivery.

- **Judge strict success first.** Verify the business result, authorization, required actions, evidence and accurate reporting. Negative cases must stop for the intended reason. Track total attempts, failures, timeouts, rework and wall time per strict success; zero successes fails the target. Text-size estimates cannot establish real speed, cost or reliability.
- **Estimate how often guidance helps.** Use exploratory runs to identify a tendency. Check whether it recurs on varied tasks in repeated, matched trials. Report observed counts and denominators by model and task, including missing results and reviewer disagreements. Small samples describe the cases tested. Check the benefit and side effects in real work before generalizing. A single surprising answer warrants investigation. Even a high success rate cannot excuse a breach of authority or a missed safeguard.
- **Require cross-project evidence.** New general rules require independent evidence from **at least two distinct projects**. Keep proposals with less evidence as project trials. Remove obsolete guidance and consolidate repetition as models, hosts and tools improve.
- **Revisit and retire.** After model, host or tool upgrades, missed defects or repeated rework, ask which real outcome removal would harm. Retire prompts when matched trials show continued reliability and net benefit without them. Preserve counterexamples, restoration conditions and an owner.

Keep experience local by default. A project may choose to generate an offline draft with `dn health feedback`, redact it and approve the exact outgoing scope. Declining feedback leaves acceptance unchanged. Maintainers decide whether to adopt and release general changes.
