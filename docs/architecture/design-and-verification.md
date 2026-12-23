# Architecture and verification

DevNorm has two repositories. Contributors edit the rules, CLI, skills and build inputs in **devnorm-source**. The release builder creates **devnorm**, the installable distribution, from one source commit. A patch applied directly to the distribution will disappear on the next build.

Use this map to find the code that owns a decision and a test that can disprove it. Run commands from the source root after following the [contribution guide](../../CONTRIBUTING.md).

## What runs where

| Component | Responsibility | Limits |
| --- | --- | --- |
| Lean definitions in `spec/DevNormSpec/` | Define the eight rules, prove properties of the decision logic and export data for the CLI and documentation. | Proofs apply to the declared inputs and model. Someone still has to establish the facts. |
| TLA+ models in `spec/protocols/` | Explore bounded sequences with interleaving, interrupted delivery, retry and lost observations. | A passing model does not establish the behavior of a Git host, a process or an external service. |
| CLI in `src/dn/` | Classify tasks, bind review to Git objects, evaluate evidence, record operations and explain the next action. | Commands check the facts and paths they can observe. A project command can have effects outside its checkout. |
| Test guard in `src/guard/` | Inspect runner discovery, changed tests, assertions and exceptions against the chosen Git snapshot. | Dynamic test generation can require an independent check. |
| Skills and templates in `kit/` | Supply the primary skill, guidance for the current stage and three explicitly selected skills. | Host discovery, loading and permission enforcement need separate checks in each host. |
| Compiler and release tools in `src/kit/` | Produce a reproducible file tree, bind verification to inputs and publish the pair in order. | Each repository has its own atomic update. The pair can be partially delivered. |

Keep project facts in the project. A Git object identifies content, a project ledger records decisions and operations, and the destination establishes whether a write took effect. A task description alone cannot establish any of those facts.

## From request to verified delivery

### 1. Establish the risk

`src/dn/route.ts` combines explicit facts with signals from changed paths. There are 64 complete combinations of the six Boolean facts in the generated routing table. Only one permits direct work before additional escalation rules apply. The impact must be known, bounded and reversible, with no change to the contract, core journey or guarantees. When a missing fact could change the decision, investigate it first. A task title can suggest a troubleshooting card without establishing risk.

A confirmed regression or repeated substantive failure requires formal handling. `src/dn/repair.ts` associates a repair with a task, behavior, hypothesis, attempt, candidate and outcome. An environment error consumes resources but gives no new evidence about the behavior. Check the current examples in `tests/repair-route.test.ts` and `tests/stage-handoff.test.ts`.

### 2. Freeze the decision before dependent work

For a formal task, bind a plan to the task revision. A single plan file suits a small design. A plan set explicitly lists files, checks and optional behavior mappings. `src/dn/plan.ts` binds the manifest and selected content. Explicit selection keeps evolving results out of the approved inputs. Reject ambiguous or duplicate entries, links and paths outside the allowed scope.

Recheck the plan in the working copy, candidate and intended combination. A change on the target alone can invalidate approval. A matching digest still leaves the reviewer responsible for identifying omitted requirements, later restrictions and flawed assumptions.

When prior review applies, a fresh non-author checks the goal, evidence and authorization, allowed and forbidden behavior including recovery, and independent expectations at each required stage. Re-register and review changed inputs before dependent work. Exercise these boundaries in `tests/plan-set.test.ts`, `tests/behavior-acceptance.test.ts` and `tests/model-binding.test.ts`.

### 3. Check what actually happened

Project tests supply observations. `src/dn/acceptance.ts` compares required checks with the task revision, plan, commit, stage, tree, target, assertion and relevant base and artifact. A direct result records the actual entry point, environment, fixture, actor and evidence. A declared behavior must refer to applicable checks. The checker cannot determine whether the author omitted a behavior entirely.

| Observation | Interpretation |
| --- | --- |
| The environment was unavailable before execution | Record `not_run`. The required check remains unresolved. |
| A started check crashed or timed out | Keep the check error. The underlying business outcome may still be unknown. |
| A request was rejected for an unexpected reason | Investigate the reason. A nonzero exit alone cannot prove the intended refusal. |
| A mandatory check failed and another has no evidence | Report failure and preserve the missing item. A later duplicate success cannot erase the failure. |
| An earlier run used another artifact or target | Obtain evidence for the intended combination. Keep the original record. |

Use `tests/acceptance.test.ts` and `tests/behavior-acceptance.test.ts` to vary stage, target and observation order. Test both a bad case and the nearest valid alternative. For a timeout, start where the user would resume. Opening a status page first could change the very state under test.

### 4. Keep review independent through changes

`src/dn/review.ts`, `delivery.ts` and `resume.ts` use the delivery scope to find relevant work, including related tasks, staged changes and retained contributions. A signature belongs to the reviewed task, candidate and baseline. Rewriting a commit, changing a filename or adding another file does not erase responsibility for retained work.

- A reviewer who contributes implementation or assertions hands off to another non-author. Recheck eligibility at opening, signing and delivery.
- A removal record covers the evidence and contributions checked at that time. A later handoff, newly discovered authorship or restored content, file type, executable bit or link can invalidate reliance on it.
- When prior findings are resolved, verify the original finding, event ordering and the eligibility of the person who supplied the evidence. A new signature on the same review ID can change the facts.
- A brief handoff should preserve the next action, blockers and unresolved operations. Use the full record when the evidence conflicts. Check a human note against the actual decision.

Git can identify trees, paths and recognizable changes. It cannot attribute every partial rewrite or determine the truth of a removal claim. Independently examine ambiguous contributions. See `tests/task-delivery.test.ts`, `tests/task-resume.test.ts`, `tests/review-snapshot.test.ts` and `tests/workflow-properties.test.ts`.

### 5. Protect the integration target

A task commit checks the index. A target update checks the combination of candidate and actual baseline using the trusted project command. An unstaged edit to configuration must never lower that requirement. The guard examines removals and renames, lost assertions, new skips and coordinated changes to implementation and existing assertions. Unknown discovery or binding requires further evidence. Approved exceptions are scoped to the exact difference and independent review.

For a batch push, reject invalid updates before starting any full check. If a full check fails, stop the remaining checks. Revalidate review obligations before allowing the write. Confirm the exact objects on the push endpoint, especially if fetch and push URLs differ. Reconciliation can share a successful full check for an identical combination in one invocation while checking each task separately.

For examples, see `tests/guard-semantic.test.ts`, `tests/exception-evidence.test.ts`, `tests/workflow-properties.test.ts` and the [runner notes](../../verification/reviews/agent-path.md).

## Recovery and side effects

The shared ledger uses SQLite. Keep it separate from the checkout and ensure the CLI and hooks identify the same project. If the association disappears or conflicts, recover the original state before continuing. A temporary checkout alone cannot isolate processes, files outside the checkout or network access.

| Situation | Safe continuation | Regression coverage |
| --- | --- | --- |
| Two workers act on one cause | Reserve against the same task and target before dispatch. Deduplicate repeated input. A credit changes capacity only. | `tests/budget-targets.test.ts`, `tests/delivery-properties.test.ts` |
| A response is lost | Retain the reservation and look up the original operation. A task ID does not identify an external attempt. Retry only with sufficient authority, budget and evidence that a retry is safe. | `tests/task-resume.test.ts`, `tests/release-intent.test.ts` |
| A previous writer remains connected during migration | Check a copy with old and new writers, collisions and injected interruption. Preserve original records on failure. | `tests/ledger-bridge.test.ts` |
| A finding recurs after a measure was recorded | Verify that the measure covered the affected path and actually took effect. Keep the earlier closure snapshot intact. | `tests/health-lifecycle.test.ts` |
| Someone wants to share a finding | Generate a local feedback draft and review a sanitized example before any separately authorized submission. | `tests/feedback.test.ts` |

## Release ordering

The builder uses an immutable source archive for delivery. Verify that the receipt covers the commit, tree, version, build digest and applicable guard base. Review the actual remote delta even when an older verified base has an identical tree. Capture the original operation, mode, endpoints and expected old refs. A preview and a retry of that preview stay read-only.

1. Prepare the product tree and annotated tags. Validate both destinations and expected old refs.
2. Update the source branch and tag atomically. Confirm the branch, tag object and peeled commit at the actual write endpoint.
3. Only after confirmation, update the distribution in the same way. If this step fails, keep the successful source result.
4. On interruption, retain the operation ID. Read the original targets before acting. Skip a matched side, stop on conflicts and keep ambiguous outcomes unresolved. Resume a rejected write only when the original conditions still hold.
5. Rebuild from the source tag and compare the entire product Git tree, including file modes. Check installation and host behavior separately.

The implementation spans `src/kit/release.ts`, `release-intent.ts`, `release-git.ts` and `verify.ts`. See `tests/release-intent.test.ts`, `tests/release-properties.test.ts` and the [regression matrix](../../verification/reviews/repair-properties.tsv). Follow the [contribution guide](../../CONTRIBUTING.md) for actual release commands.

## Model coverage and reproduction

The Lean exporter generates rule text, decision data, gates and protocol configurations. Edit the source definitions, then rebuild. `check:standard` checks the recorded inputs, generated artifacts, rule blocks, skill bindings and document structure. A clean result is useful even without the formal toolchain. A proof change requires rebuilding the proofs themselves.

```sh
bun run spec:build
bun run check:standard
bun run spec:protocols
bun test ./tests/model-binding.test.ts ./tests/properties-and-diff.test.ts
```

| Model | What to vary |
| --- | --- |
| `Route.lean`, `Facts.lean` | Complete and incomplete routing facts, escalation and prior review. |
| `Task.lean`, `Verification.lean`, `Health.lean` | Candidate and approval identity, follow-up verification, repeated or missing checks and evidence for closure. |
| `Dispatch.tla` | Authorization, shared budget, a reservation before a call and evidence retained through settlement. |
| `Retry.tla` | Missing receipts, original operation identity, safe retries and at most one effect. |
| `InputGate.tla` | One input owner, prompt generation, approval menus and lock release. Host integration needs its own tests. |
| `ReleaseRefs.tla` | One claimed operation, two possible repository pairs, competing writes, interruption and ordered confirmation. Claim races and concrete Git details require implementation tests. |

For each protocol, run the normal configuration and the declared disabled-guard variants. A mutation counts only when TLC reports the qualifying safety violation, including the expected invariant where specified. Configuration errors, timeouts and process failures cannot establish detection. Compare the exported examples with real CLI traces over Git and SQLite. Recheck the mapping after changing either side.

For evidence about agent behavior rather than deterministic checks, see [evaluating the first implementation](design-decisions-and-first-implementation.md).
