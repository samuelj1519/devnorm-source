# Formal task record

For small direct software changes, verify against the original request. For formal engineering work, use the existing issue or copy this form. Fill in applicable fields and link existing evidence. Freeze criteria in the plan before implementation. Keep this record, observations, reviews and receipts separate from the frozen inputs.

Register the exact plan in the project record. For multiple inputs or declared checks, list all approved inputs and their digests in a manifest with repository-relative paths. Verify the registered inputs for prior review. If frozen inputs change, register again under the same task ID and repeat applicable prior review. Once any target has a receipt, open a linked task and retain prior obligations.

## Scope

| Field | Record |
| --- | --- |
| Identity | Project `<projectId>`, task `<taskId>`, revision `<revision>` and related task IDs |
| Goal | Original request, effective changes, who is blocked and where, priority outcome, success criteria and behavior to preserve. Separate requested deliverables from hypotheses. |
| Routing and roles | Risk facts, `dn route` result and `prior_review`, human decision maker, author, independent lead reviewer and authorized acceptance owner. Identify people or sessions. Delegation grants no extra authority. |
| Baseline and authority | Commit SHA, target refs and endpoints, objects in scope, permitted actions and authority, spending, attempt or time limits |

## Plan and prior review

- **Frozen plan.** Link the exact version and record SHA-256 `<planSha256>`.
- **Trade-offs.** How will the user finish? Why will this work? Compare the strongest alternative and project priorities. Who bears each cost? Which result or safeguard would disappear without each new mechanism? Cite deciding evidence and what would change if it failed. Link long-term [architecture decisions](architecture-decision.md).
- **Domain and state.** Identify rule sources, conflicts and precedence, object identity, authoritative facts, allowed transitions and forbidden combinations. Who can reject early or act automatically?
- **Architecture and scope.** Trace the original action to the recipient's result. Identify gaps in the first complete path, final writer, transaction and trust boundaries, recovery, compatibility, migration, applicable models and their implementation mappings.
- **Prior review.** Name the non-author, exact inputs, evidence for the [four criteria](../standard/2-workflow.md#23-design-review-and-modeling), verdict and receipt. For conditional findings record each condition and verifier. Register `PASS` only after confirming every condition. Register `FAIL` for a failed review.

For example, an [image](adoption.md#1-project-instructions) can fill 60 columns or use 56 to preserve its proportions. Link an approved example and its rationale if available. If the trade-off remains open, show both renderings of the same image and ask whether four fewer columns are acceptable. A proposed tolerance becomes a commitment only after agreement.

For handoff, link original records and add only changes and open questions. Preserve who confirmed what, when, for which scope and decisions. Follow-up questions and suggestions leave commitments intact. Apply new constraints immediately and check authority separately.

## Critical behavior and independent verification

Work backward from the goal and forbidden consequences to find omissions. For ambiguity or shared state, include a comparison that distinguishes the alternatives. For large combinations, vary inputs, order and fault timing while checking the same invariants. Link existing tests, commands and original evidence. Extend verification to related features sharing observable results or invariants.

For example, when direct resume on another device is promised, compare resuming immediately with viewing progress first from the same initial state. Confirm actual receipt by original ID. If direct action is blocked, find where the decision changed. If shared recovery fails, pause dependent expansion. If technical checks pass but the user still has to intervene, revisit activation, actual steps and priorities.

| Behavior and check | Stage and target | Preconditions, order and entry point | Independent expectations and observations | Results and originals |
| --- | --- | --- | --- | --- |
| `<behavior ID, check ID, required or optional>` | `<stage, target, evidence level, operator>` | `<actions, failure, recovery, legacy path>` | `<basis, final effect, rejection reason, unaffected objects>` | `<direct observations, exit code, verdict and evidence link>` |

- **Manifest mapping.** List acceptance items in `checks`. Optional `behaviors` reference behavior IDs in the frozen plan. Link each to one or more required checks in the same stage and target. Share checks only for shared outcomes. Every other required check must still pass.
- **Run record.** Identify task, revision, plan digest, commit and tree, applicable baseline, artifact, entry point, environment, fixtures, operator and originals. Distinguish direct, indirect and reused evidence. Use `not_run` when a check never started. A validator timeout or crash after startup fails the check and leaves the business result unknown.
- **Test replacement or retirement.** Link the original exception and review. Explain original protection, grounds for replacement or retirement, approval for the exact diff, runner discovery, positive and negative cases, and restoration conditions.
- **Efficiency claims.** Specify comparison, strict success, primary measure, scope, protected outcomes and exit conditions. Report every attempt and cost per strict success under [section 3.4](../standard/3-quality.md#34-evaluate-changes-to-the-standard).
- **Significant incidents.** Link the original event, missed detection, reasons for wider harm, failed safeguards, containment and recovery. List pending responsibilities, replay entry points and conditions for reassessment.

## Review and closure

| Record | Include |
| --- | --- |
| Independent review | Fresh non-author session, candidate commit and tree SHAs, baseline, clean copy, firsthand replays, gaps and `not_run`, findings, follow-up evidence and signed verdict (`FAIL` takes precedence over `PENDING`, then `PASS`). |
| Delivery | Baseline, candidate, combined tree and full check evidence, each target ref, landed commit or grounds for cancellation, receipts, reconciliation time and unconfirmed outcomes |
| Outcomes | Candidate behavior, activation and evidence, user completion, product benefit or next observation |
| Handoff | Current goal, latest constraints, applicable approvals, pending operation causes, targets and original IDs, remaining budget, next owner, allowed actions and stop conditions |

After interruption check the original project record, plan digest, current candidate and remaining authority. For unknown effects, query `dn op status --id <operation-ID>` and the destination read-only. Never resend while uncertain.
