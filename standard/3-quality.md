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

1. **First finding.** Classify by the violated constraint, such as “a later request must preserve a completed result.” Record class, cause and owner with `dn health finding`. When automation is feasible, consider existing code rules, static checks, then architecture or behavior tests. Register the work.
2. **Second finding.** Reuse the same `--class` across cycles. Register prevention work with `dn health prevent`. If automation is infeasible, state why and give the manual check and exit conditions in `--manual-step`. Missing registration or unresolved blockers prevent `dn health close` from closing the cycle (`HealthInv`).
3. **Replay.** Trace the missed detection to the original case. Fix it close to the rule. In isolation, verify rejection for the intended fault and acceptance of a nearby valid case. Link firsthand evidence with `dn health resolve --evidence`. Registering work alone cannot establish recovery.

Use `--event` to distinguish repeated reports of one incident from separate occurrences across cycles. Link target, affected version, controlled sample and original task. Late reports predating a safeguard and cases outside its scope can count independently without showing the safeguard failed. For unknown scope, investigate and add facts to an open cycle under the original event ID. Keep the earlier snapshot intact. An applicable counterexample requires rechecking the measure even when a ticket exists. See `dn health --help`.

For each target and measure revision, distinguish registration, implementation, positive and negative verification, and activation. Replay the original counterexample with fresh evidence. Prior approval covers only the prior revision. At closure keep the snapshot, owner and next review point. Verify finding disposition, cycle closure and activation separately. Carry follow-up into a new cycle while preserving the earlier conclusion. Consult the related task's `health` summary or `dn health status`. Pending measures must stay out of unrelated acceptance decisions.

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

**Design the comparison first.** For significant workflow, harness or guidance changes, select representative tasks. Fix goals, inputs, expectations, primary measures, protected outcomes, acceptable variation and retest conditions. First replay success, denial and recovery offline. For live trials check authority and budget separately. Hold project, runner, model, host and reasoning level constant. Isolate sessions and alternate order. Compare wording, staged retrieval and tool output separately before measuring the combination.

**Judge strict success.** Based on information available in each round, verify the business result, authorization, required actions and order, evidence and accurate reporting. Negative cases must stop or reject for the intended reason. Missing checks, unauthorized attempts even if blocked by the host, false claims or lost protections prevent rollout. Record later recovery separately. Reconcile planned cases, strict successes, false accepts, false rejects, missing evidence and untested items.

To evaluate decisions, vary irrelevant history and decisive facts separately. Irrelevant history should leave the choice stable. Decisive changes should produce a justified switch or pause. A pair succeeds only if both cases lead to appropriate decisions for the right reasons. Retest with a different task type held out during tuning. If key signals are missing, examine inputs and host capabilities first.

**Measure total cost.** Calculate separately by task type and group. Count every attempt, including failures, timeouts, environment errors, unproductive exploration and rework. Each instance that ultimately succeeds within budget counts once. Zero successes fails the target. Report missing measurements.

| Cost per strict success | Calculation |
| --- | --- |
| Uncached input | Sum uncached input across all attempts and divide by strict successes. Deduct cached tokens only if the host confirms the total includes them. |
| Wall time | Divide total wall time by strict successes. Fix start and end points in advance. Include waiting, rework and agreed checks. Count overlapping intervals by elapsed time. |

For each task also report cumulative input, cache, output including its reasoning component, observed peaks, time to first useful result, initial routing, tool round trips, repeated exploration, returned volume and rework. Avoid double counting. Distinguish command events from round trips. Text size and offline reductions can help explain results but cannot establish real usage, speed, billing or adoption. Keep raw traces in a controlled environment.

**Adopt or retire.** Report sample size, paired differences, sensitivity to outliers and untested areas. Apply the agreed trade-off when measures diverge. Report the first design choice, first working connection, self-correction and delivery returns separately. An earlier correction establishes earlier detection. When criteria fail, evidence is incomplete or comparisons are invalid, keep the trial out of distribution, restore the proven path and retain open duties. Trials must preserve existing protections.

New general rules require independent evidence from **at least two distinct projects**. Repeated incidents in one project count as one source. Keep proposals with less evidence as project trials. Reuse native tools for automation. Integrate rules into the relevant chapters and remove obsolete guidance. Projects upgrade explicitly to a pinned version or commit.

Revisit affected guidance after model, host or tool upgrades, missed defects, false rejections or repeated rework. Ask which real outcome removal would harm. Consolidate repetition and supply infrequent instructions on demand. Retire prompts when matched trials show continued reliability and net benefit without them. Retain counterexamples, restoration conditions and an owner. Compare changed version obligations under common business criteria. A changed measurement definition cannot establish efficiency. Follow [section 3.3](#33-lasting-safeguards-and-temporary-measures) for authority, commitments and essential safeguards.

Keep experience local by default. A project may choose to generate an offline draft with `dn health feedback`, redact it and approve the exact outgoing scope. Declining feedback leaves acceptance unchanged. Maintainers decide whether to adopt and release general changes.
