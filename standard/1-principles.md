# 1. Engineering principles

Establish correctness, authorization, complete evidence and accurate reporting before comparing the total cost of each successful task. Keep product outcomes, mandatory safeguards and diagnostic metrics distinct.

## 1.1 Requirements and boundaries

### 1.1.1 Design for the task

Start from the original request and confirmed changes. Identify who is blocked, where, what should improve and which behaviors must survive. Separate facts, hypotheses, unknowns and commitments. Verify the reasons behind a proposal and keep the requested deliverables. When the goal is unclear, show the effects of different choices on one example. Ask for a decision only when evidence leaves a consequential trade-off for a person to resolve.

**Simplify the entire path.** Compare the current approach, a process change, removing the cause, reuse and custom development under the same starting conditions, load and guarantees. Build only what existing capabilities cannot provide. Follow the user's steps. What would the recipient still be unable to do? What outcome or protection would disappear without a proposed step, state or service? Use records, verifiable bounds or a safe trial. Stop when one counterexample settles the choice.

A musician wants a later rehearsal slot and fears losing the original one. Moving the cancellation button or opening the booking page after cancellation both assume the musician must release the first slot. If the service can preserve it when a change fails, check availability and let the musician confirm a direct exchange. If cancellation must come first, an availability check cannot guarantee the exchange.

Others also leave before cancellation. Their reasons remain unknown. A promise to keep the original booking rules out canceling first. For changes intended to address abandonment, check authorized feedback. When follow-up is needed and permitted, ask what users saw and what they wanted to do next.

### 1.1.2 Assign responsibility and review independently

People set goals, trade-offs and authority. Authors choose reversible means within those limits. Eliminate options that break commitments. Compare the rest over the same maintenance horizon, actual load and safeguards. Identify who pays for delays, migration, mistakes and recurrence. For similar outcomes and costs, favor fewer dependencies and less state while keeping rollback possible. If goals or effects are unclear, limit work to bounded read-only investigation and define what would change the next step. A non-author lead reviewer checks formal candidates against independent criteria.

## 1.2 Design and reliability

### 1.2.1 Give rules a clear owner

Trace the user's first action to its final effect. Establish who is involved, which conditions and exceptions apply, their precedence and the result. Let the owner of the facts decide once. Other entry points reuse the decision and keep their own permissions and host protections. If different outcomes look identical, seek distinguishing facts at the source. Refer conflicts involving commitments to the decision maker. Test actual recipients and existing callers when contracts, formats or dependencies change.

### 1.2.2 Expose useful interfaces

People and agents should be able to start in a real initial state, use a public interface and check the result where it takes effect. Reuse existing UI, CLI, API and diagnostics. For consequential actions separate **preview, execution and status lookup**. Use receipts to show status, missing requirements and reasons, permitted next actions and when to stop or recover. Preserve complete results and links to originals. Summaries cannot grant permission, conceal errors or cancel later obligations.

### 1.2.3 Parse inputs and model state

Parse external configuration, files, requests and model output into typed values at the boundary. Define identity, relationships, authoritative and derived values, why data persists and when it expires. Specify legal transitions, forbidden combinations, transaction boundaries and visibility over time.

Test histories that produce the same signal but require different actions. Both an unsent operation and a lost receipt may leave no visible result. Without distinguishing evidence, pause writes and query the original operation. For concurrency, retries and persistent state ordering, see [section 2.3](2-workflow.md#23-design-review-and-modeling).

### 1.2.4 Control complexity and isolate writes

Set sunk costs aside. Compare viable options under the same workload, outcomes and protections. Then include real migration, compatibility, testing, maintenance and in-flight obligations. Distinguish business constraints, environment limits, legacy burdens and complexity introduced by the design. Explain which costs disappear, which appear, who inherits them and what would change the choice.

| Area | Compare |
| --- | --- |
| Domain and data | Legal states, duplicate facts, consistency, scale and growth |
| Structure and operation | Interfaces, dependency direction, processes, isolation, resources and latency |
| Failure and verification | Partial success, retries, compensation, recovery windows, test environments, detection and diagnosis time |
| Construction and use | One-time setup, migration and reversal alongside recurring reading, queries, waiting, verification, rework and maintenance |

Compare existing capabilities, custom work and third-party options for fit, maturity, maintenance, license, security, version pinning, offline reproduction, operations and exit cost. Identify assumptions that could overturn the design. Reuse reliable evidence from the target environment. Run the smallest distinguishing check for remaining questions. Stop when evidence is sufficient. Change course on a false premise and defer only dependent decisions when evidence is missing.

Prefer one author for the first complete path. Parallelize after interfaces and write ownership are clear. Isolate worktrees, databases, queues and external accounts. Use dynamic ports through configuration or `port: 0`, separate output and temporary directories, and a single lockfile writer. Shared writes need one owner, mutual exclusion or an atomic transaction. Find large external tools through explicit environment variables first, then pinned local versions. If absent, provide installation instructions without adding a production dependency.

Before review and commit, inspect `git diff`. Remove unrelated changes, comments that restate logic, redundant wrappers and temporary fallbacks. Use the recommended path in common examples. Limit legacy support to its promised scope. Migrate callers before deleting unused code and interfaces. After declaring public entry points, check for unused files, exports and dependencies.

### 1.2.5 Make retries safe

Persist target, inputs and operation ID before starting an interruptible external action. After timeout or lost receipt, look up the original operation read-only. Retry only with authority, sufficient budget and either confirmation that every earlier attempt had no effect or a still-valid idempotency key for the same scope and target. Compensate separately for external harm a rollback cannot undo.

## 1.3 Testing and diagnosis

### 1.3.1 Test behavior against independent expectations

Before implementation, derive critical behavior, public entry points and failure conditions from contracts, user examples, independent data or verified previous behavior. Never derive expected answers from candidate output. Choose the earliest reliable check that helps locate the error. Verify critical work through its final result.

| Risk | First checks |
| --- | --- |
| Invalid representations, uniqueness, dependency direction | Types, parsers, database constraints, compilation and static checks |
| Calculations, permissions and conflicting rules | Decision tables and behavioral unit tests covering boundaries and rejection reasons |
| Parsing, transitions, rewriting and migration | Characterization, property, differential or round-trip tests |
| Components, concurrency and recovery | Integration with real dependencies, fault injection and modeling where needed |
| Core journeys | End-to-end operation and readback through the delivered UI, CLI or API |

For many combinations, vary inputs, event order and fault timing in isolation. Check independent invariants and retain replayable counterexamples. Use full paths to verify connections and user outcomes. Extend checks to related features only for shared observable results or invariants.

Test critical guards against an intentionally faulty version and a valid nearby case. Confirm rejection for the intended reason and acceptance of valid behavior. For instance, test cancellation by a non-owner on an order that is still cancelable. Verify the authorization failure and that the reservation remains intact.

### 1.3.2 Preserve evidence and test protection

Names, examples, assertions and the original plan should identify the protected behavior, source of expectations, detectable fault and value beyond existing checks. Reject tests that merely increase counts, copy implementation logic, accept candidate snapshots unchecked or duplicate protection without diagnostic value. Preserve order checks when sequence controls authority or idempotency, and separate checks for paths that have failed independently. Pure internal refactors should pass behavioral tests.

Keep commands, exit codes, exact commit SHAs and original logs for failures and repaired replays. Include UI screenshots where applicable. Follow [section 2.4](2-workflow.md#24-implementation-and-test-protection) for test changes. Mark checks that never ran `not_run` and gaps `uncovered`. For replacement and retirement see [exceptions](#15-thresholds-and-exceptions).

### 1.3.3 Find the first divergence

Trace failure from the entry point to the earliest divergence and check other callers of the same invariant. Compare at least two competing hypotheses with the cheapest distinguishing experiment. Measure performance and cost with equivalent inputs, environment, load and correct results. After two consecutive failed substantive repairs under one hypothesis, challenge the common premise and escalate to formal work.

Contain ongoing harm within authority. Verify pending operations and effects already in place. Assign an owner and exit conditions for residual risk. For recurring problems in long-lived systems, remove the conditions that permit failure. A local change can suffice if an atomic constraint covers every supported entry point. With no evidence of benefit, keep current behavior and specify when to reconsider.

For significant incidents record why they occurred, escaped detection, grew in impact and evaded earlier safeguards. Classify findings as confirmed, unresolved or inapplicable from original state and traces. Check recovery on the original case, a valid neighbor and other affected interfaces. Reassess durable measures under [chapter 3](3-quality.md).

## 1.4 Automation and handoff

### 1.4.1 Keep one task record

Record decisions, independent expectations and links to originals in the original task. Retrieve guidance by role and stage. Define acceptance during design. Handoff adds changes, open obligations, original operation IDs, remaining budget and the next owner. Resume by checking the original ledger and current candidate.

### 1.4.2 Automate deterministic rules

Prevent recurring misuse through interfaces and data structures first. Use types and static checks for mechanically decidable risks, then property and behavioral tests, formal verification and runtime invariants as needed. The harness checks versions, authority and evidence across steps. Cards guide current actions. Prefer native tooling for dependency management, pinned versions and isolated builds.

Separate read-only checks from explicit repairs. Match check frequency to cost.

| When | Scope |
| --- | --- |
| Commit | Aim for under one second. Check staged test protection, light static rules and formatting locally, offline and deterministically. Hooks must leave the index intact. |
| Iteration | Target checks taking seconds for types, logic, dependency boundaries and core unit tests. |
| Delivery | Share one offline deterministic command across contributors, agents and CI for strict static analysis, full tests and real builds. |
| Periodic | Schedule network-dependent vulnerability checks, license audits, benchmarks and fuzzing in CI or before release. |

Scripts and CLIs must support noninteractive invocation. Errors should identify the rule, file or value, remedy, recheck command and location of original evidence. Expand long logs on demand.

## 1.5 Thresholds and exceptions

Hard gates protect confirmed requirements for correctness, security, architecture and tests. Coverage, complexity, line counts, surviving mutations, test mix and card or command counts are diagnostic. Do not impose routine gates for 100% coverage, fixed length or comment quotas in private code. Apply strict production defaults. Adjust only non-correctness rules for test scope. Give every local exception a reason and recovery conditions.

Record existing violations individually. Keep new ones out of the baseline. Raising thresholds, disabling rules, widening exclusions or changing existing assertions requires decision maker approval of the exact diff, reason, substitute protection and recovery procedure. Authors cannot self-approve. Follow [test protection](2-workflow.md#24-implementation-and-test-protection).

1. Identify the original rule, historical defects, entry points and special environments. Keep protection you cannot explain.
2. For unchanged commitments, confirm the native runner discovers and executes the replacement in isolation. Replay the original failure or a deliberate fault and a valid nearby case. Without evidence of equivalence keep or restore the old test. For an approved retirement, verify the new contract, compatibility and migration. Pause affected changes if evidence is missing.
3. Bind the exact exception by file, rule and `diffSha256`. Use `reviewRef` for verified grounds and their digest, linking the original behavior, replacement tests and replays. Store candidate observations separately. The tool checks the binding. An independent reviewer verifies approver identity and actual protection. Repeat review if the runner or replacement changes.

### Five questions for reviewers

1. What blocks the user? Could an existing capability or smaller change solve it? Who absorbs the cost?
2. Where did expected results come from? Were the original failure, a valid neighbor and supported older paths replayed?
3. Who owns writes, sending and recovery? How can the original operation be checked if its result is unknown?
4. How does the evidence cover affected architecture, compatibility, security, accessibility and test protections?
5. What is known about behavior, activation, user completion and benefit? Which gaps block further action?

See the [source inventory](../verification/sources.json).
