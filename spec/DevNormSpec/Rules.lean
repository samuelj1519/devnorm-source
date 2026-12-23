import DevNormSpec.Core

namespace DevNorm

/-- Single Source of Truth for the 8 core normative rules of DevNorm.
    Generated Markdown rule blocks, Harness gates, and Agent micro-cards derive from this list. -/
def allRules : List Rule := [
  { id := "simple-route"
    version := 6
    sectionPath := "standard/2-workflow.md"
    en := "Confirm user task, expected improvement, and allowed impact first. Mandatory prior-review changes—including reversible contract-preserving core-journey changes—route to formal. Only known, reversible, bounded, contract- and guarantee-preserving tasks with an effective outcome check take the direct route. Escalate demonstrated regressions or repeated failed repairs to formal; environment failures consume budget and remain pending."
    appliesSummary := "Every incoming task before editing code or running side-effecting operations."
    requiredGuards := ["priorReview"]
    cards := ["prior-review", "implement"]
    theorems := [
      "DevNorm.facts_all_count",
      "DevNorm.route_direct_iff",
      "DevNorm.route_formal_iff",
      "DevNorm.core_product_never_direct",
      "DevNorm.unknown_never_direct",
      "DevNorm.prior_review_implies_formal"
    ] },
  { id := "prior-design-review"
    version := 6
    sectionPath := "standard/2-workflow.md"
    en := "Material changes to core journeys, commitments, authority or trust, shared writes or transaction order, data integrity, migration or recovery, and irreversible real effects require formal review before implementation. A fresh non-author session checks the exact plan, architecture, applicable models and tests. Require all four conditions. The task fits product principles, evidence supports assumptions and trade-offs with approvals in place, business cases cover allow, deny, failure and recovery, and critical behaviors have independent expectations and staged checks. Halt dependent work on gaps. Reuse applicable approval only for the same task and unchanged plan. Register and review changes again."
    appliesSummary := "Formal tasks triggered by coreProduct, unknown, irreversible, or guaranteeChange."
    requiredGuards := ["priorReview"]
    cards := ["design", "prior-review"]
    theorems := [
      "DevNorm.prior_review_implies_formal",
      "DevNorm.revise_preserves_plan",
      "DevNorm.revise_plan_requires_prior",
      "DevNorm.inv_step",
      "DevNorm.guards_necessary"
    ] },
  { id := "test-protection"
    version := 5
    sectionPath := "standard/2-workflow.md"
    en := "Never delete or weaken tests to pass. Check staged and committed diffs. For assertion-only additions on simple tasks, the author demonstrates detection of the target error. Formal reviewers check the reason and protection for each change. Pause deletions, renames, assertion reductions, new skips, joint source and existing assertion edits, expectation changes or weaker safeguards. Obtain owner approval of the exact diff, rationale, replacement protection and recovery. An independent test or tool owner verifies or implements it. Submit spec, implementation, tests and exception together for independent review."
    appliesSummary := "Staged changes via `dn gate commit` or `dn guard tests`. Use `dn guard tests --base REF` for a range."
    requiredGuards := ["currentProof"]
    cards := ["implement", "tdd"]
    theorems := [
      "DevNorm.method_step_decreases_measure",
      "DevNorm.env_failure_blocks_apply_fix"
    ] },
  { id := "formal-review-gate"
    version := 5
    sectionPath := "standard/2-workflow.md"
    en := "A non-author reviewer in a fresh session checks the exact candidate on a clean copy and personally runs critical paths. Verdict precedence: FAIL (known mandatory failure, still listing gaps) > PENDING (no known failure, missing evidence) > PASS. No retained contributor may sign. If reviewer-authored code or assertions enter the candidate, hand off sign-off to another non-author."
    appliesSummary := "All formal tasks before acceptance or target integration."
    requiredGuards := ["independentReview", "currentProof"]
    cards := ["review", "verify"]
    theorems := [
      "DevNorm.inv_step",
      "DevNorm.inv_run",
      "DevNorm.contributor_cannot_review",
      "DevNorm.late_contribution_invalidates_review",
      "DevNorm.task_history_mono",
      "DevNorm.contributor_excluded_after_trace",
      "DevNorm.reach_formal_done",
      "DevNorm.reach_rechecked_after_rework",
      "DevNorm.guards_necessary"
    ] },
  { id := "integration-trusted-full"
    version := 5
    sectionPath := "standard/2-workflow.md"
    en := "Before updating any integration target (merge, cherry-pick, rebase, squash, direct commit or direct push), verify authority and a trusted full verification bound to the exact (target base, candidate) combination. Check applicable prior approvals and independent reviews for every formal task. Repeat review and verification when the base or candidate advances."
    appliesSummary := "Any write to an integration target (`commitTarget`, `pushTarget`, `merge`, `publish`)."
    requiredGuards := ["authorized", "trustedFull", "currentProof", "priorReview", "independentReview"]
    cards := ["close"]
    theorems := [
      "DevNorm.inv_step",
      "DevNorm.auth_mono",
      "DevNorm.auth_mono_run",
      "DevNorm.reach_rechecked_after_base_advance",
      "DevNorm.base_advance_invalidates_review",
      "DevNorm.stale_evidence_stays_invalid",
      "DevNorm.behavior_refs_iff",
      "DevNorm.stage_pass_iff",
      "DevNorm.stage_permutation",
      "DevNorm.stage_failure_dominates",
      "DevNorm.scan_checks_iff",
      "DevNorm.checks_permutation",
      "DevNorm.failed_check_blocks",
      "DevNorm.duplicate_check_blocks",
      "DevNorm.last_wins_counterexample",
      "DevNorm.guards_necessary"
    ] },
  { id := "production-recovery"
    version := 3
    sectionPath := "standard/2-workflow.md"
    en := "Any operation altering production behavior, data, or external effects requires pinned artifacts, authorization, rollout scope, observation window, stop criteria, and rehearsed recovery beforehand. On stop criteria, missing evidence, or unknown outcome, halt rollout and query read-only state before rollback or forward fix. Track delivery, service verification, user task completion, and observed value separately."
    appliesSummary := "Production deployments, rollouts, and post-incident recovery."
    requiredGuards := ["authorized"]
    cards := ["verify", "incident"]
    theorems := [
      "DevNorm.outcome_new_id_never_while_unknown",
      "DevNorm.outcome_followup_resets_verification",
      "DevNorm.outcome_inv_step",
      "DevNorm.outcome_inv_counterexample",
      "DevNorm.outcome_history",
      "DevNorm.outcome_completion_requires_confirmation"
    ] },
  { id := "git-delivery"
    version := 5
    sectionPath := "standard/2-workflow.md"
    en := "Commit, integrate, tag, push, and install require separate authorization. Task commits check exact staged trees; target updates require trusted full verification of the combined tree; remote pushes are atomic. Read back each pushed ref at its destination. For annotated tags check both the tag object and peeled commit SHA. Preview and preview retries are read-only. Resume the original operation, mode and targets. Query unknown results without resending. Enforce exact old values and fast-forward checks at write time."
    appliesSummary := "All Git commit, merge, tag, and remote push operations."
    requiredGuards := ["authorized", "trustedFull"]
    cards := ["close"]
    theorems := [
      "DevNorm.auth_mono",
      "DevNorm.reach_direct_done",
      "DevNorm.non_terminal_can_stop"
    ] },
  { id := "bounded-dispatch"
    version := 4
    sectionPath := "standard/2-workflow.md"
    en := "For automated dispatch and metric optimization, a controller atomically claims work and reserves shared budget by project, original task, cause and target. Duplicate notifications trigger no extra calls. Funding and authority are independent. Stop paid work on unknown cost or unknown or insufficient funds. Retain uncertain reservations and query the original operation ID. Retry only with authority and funding plus confirmed absence or a valid original idempotency key. Establish strict task success before comparing efficiency and include failures and rework in cost. Register prevention on a second occurrence."
    appliesSummary := "Multi-agent dispatch, metric-driven retries, and periodic prevention checks."
    requiredGuards := ["authorized"]
    cards := ["metrics", "incident"]
    theorems := [
      "DevNorm.health_inv_step",
      "DevNorm.health_prevention_guard_necessary",
      "DevNorm.event_replay",
      "DevNorm.applicable_event_reopens",
      "DevNorm.old_proof_rejected",
      "DevNorm.activation_covers_events",
      "DevNorm.closure_preserves_debt"
    ] }
]

def targetChecks : List String :=
  ["authorized", "priorReviewIfRequired", "independentReviewIfFormal", "trustedFull(base,candidate)", "testGuard"]

/-- Harness gate definitions compiled directly into `spec/generated/gates.json`. -/
def allGates : List GateSpec := [
  { op := .commitTask
    requires := ["authorized", "stagedQuickCheck", "testGuard"]
    ruleId := "git-delivery" },
  { op := .pushTask
    requires := ["authorized", "remoteReadback"]
    ruleId := "git-delivery" },
  { op := .commitTarget
    requires := targetChecks
    ruleId := "integration-trusted-full" },
  { op := .pushTarget
    requires := targetChecks ++ ["remoteReadback"]
    ruleId := "integration-trusted-full" },
  { op := .merge
    requires := targetChecks
    ruleId := "integration-trusted-full" },
  { op := .publish
    requires := targetChecks ++ ["annotatedOrSignedTag", "exactOldRefs", "fastForward", "atomicPush", "twoRepoReadback"]
    ruleId := "git-delivery" },
  { op := .install
    requires := ["authorized", "verifiedArtifactHash"]
    ruleId := "git-delivery" }
]

def releaseMutations : List (String × String) :=
  [("noSourceLease", "PreserveForeign"), ("noKitLease", "PreserveForeign"),
   ("kitBeforeSource", "KitFollowsSource"), ("noMode", "PreviewReadOnly"),
   ("noTarget", "PinnedTarget"), ("noOpId", "SameOperation"),
   ("noReadback", "ExactReceipt"), ("blindRetry", "OnlySafeRetry")]

/-- The 4 pure-concurrency / lost-receipt TLA+ protocols retained alongside the Lean 4 kernel. -/
def allProtocols : List ProtocolConfig := [
  { id := "InputGate"
    specFile := "spec/protocols/InputGate.tla"
    cfgFile := "spec/protocols/InputGate.cfg"
    specification := "Spec"
    constants := [("DisabledGuard", "\"none\""), ("MaxWait", "2")]
    invariants := [
      "TypeOK",
      "NoSendWithoutLock",
      "SameGenerationAtSend",
      "NoPromptInApprovalMenu",
      "ApprovalNeedsCompleteRequest",
      "NoResendUnknown",
      "OneInputOwner",
      "ReleaseBeforeSuccess",
      "FailedReleaseStopsInput",
      "BlockedNotified"
    ]
    properties := ["EventuallyTerminal"]
    mutatedGuards := ["unlocked", "promptInMenu", "partialApproval", "resendUnknown"] },
  { id := "ReleaseRefs"
    specFile := "spec/protocols/ReleaseRefs.tla"
    cfgFile := "spec/protocols/ReleaseRefs.cfg"
    specification := "Spec"
    constants := [("DisabledGuard", "\"none\"")]
    invariants := [
      "PreserveForeign",
      "ExactReceipt",
      "KitFollowsSource",
      "AtMostOncePerRepo",
      "PreviewReadOnly",
      "PinnedTarget",
      "SameOperation",
      "OnlySafeRetry"
    ]
    properties := ["EventuallyTerminal"]
    mutatedGuards := releaseMutations.map Prod.fst
    mutationInvariants := releaseMutations },
  { id := "Retry"
    specFile := "spec/protocols/Retry.tla"
    cfgFile := "spec/protocols/Retry.cfg"
    specification := "Spec"
    constants := [("DisabledGuard", "\"none\"")]
    invariants := [
      "OnlySafeRetry",
      "AtMostOneEffect",
      "EveryRequestFunded",
      "HoldOriginal",
      "AbsencePreserved",
      "NewIdAfterResult"
    ]
    properties := ["EventuallyTerminal"]
    mutatedGuards := ["staleAbsence", "expiredKey", "unknownCost", "freeRetry", "releaseOnRetry", "forgetAbsent", "newIdWhileUnknown"] },
  { id := "Dispatch"
    specFile := "spec/protocols/Dispatch.tla"
    cfgFile := "spec/protocols/Dispatch.cfg"
    specification := "Spec"
    constants := [("DisabledGuard", "\"none\"")]
    invariants := [
      "OneReservationPerCause",
      "WithinTaskBudget",
      "CreditOnlyChangesCap",
      "OnlyAuthorized",
      "KnownBeforeSpend",
      "ExplainedBeforeClosure",
      "ReservedBeforeCall",
      "NoTestForMetric",
      "EvidenceRetained"
    ]
    properties := ["ReservationSettles", "EvidenceReachesDecision"]
    mutatedGuards := ["race", "bypass", "stickyGrant", "cheap", "closeUnclear", "grantMoney", "buyAuthority", "reset", "repeat"] }
]

/-- Master list of all theorems audited by `Export.lean` via `Lean.collectAxioms`. -/
def allVerifiedTheorems : List String := [
  "DevNorm.facts_all_count",
  "DevNorm.route_direct_iff",
  "DevNorm.route_formal_iff",
  "DevNorm.core_product_never_direct",
  "DevNorm.unknown_never_direct",
  "DevNorm.prior_review_implies_formal",
  "DevNorm.inv_step",
  "DevNorm.inv_run",
  "DevNorm.auth_mono",
  "DevNorm.auth_mono_run",
  "DevNorm.non_terminal_can_stop",
  "DevNorm.reach_direct_done",
  "DevNorm.reach_formal_done",
  "DevNorm.reach_rechecked_after_rework",
  "DevNorm.reach_rechecked_after_base_advance",
  "DevNorm.guards_necessary",
  "DevNorm.revise_preserves_plan",
  "DevNorm.revise_plan_requires_prior",
  "DevNorm.contributor_cannot_review",
  "DevNorm.late_contribution_invalidates_review",
  "DevNorm.task_history_mono",
  "DevNorm.contributor_excluded_after_trace",
  "DevNorm.base_advance_invalidates_review",
  "DevNorm.stale_evidence_stays_invalid",
  "DevNorm.behavior_refs_iff",
  "DevNorm.stage_pass_iff",
  "DevNorm.stage_permutation",
  "DevNorm.stage_failure_dominates",
  "DevNorm.scan_checks_iff",
  "DevNorm.checks_permutation",
  "DevNorm.failed_check_blocks",
  "DevNorm.duplicate_check_blocks",
  "DevNorm.last_wins_counterexample",
  "DevNorm.outcome_new_id_never_while_unknown",
  "DevNorm.outcome_followup_resets_verification",
  "DevNorm.outcome_inv_step",
  "DevNorm.outcome_inv_counterexample",
  "DevNorm.outcome_history",
  "DevNorm.outcome_completion_requires_confirmation",
  "DevNorm.health_inv_step",
  "DevNorm.health_prevention_guard_necessary",
  "DevNorm.event_replay",
  "DevNorm.applicable_event_reopens",
  "DevNorm.old_proof_rejected",
  "DevNorm.activation_covers_events",
  "DevNorm.closure_preserves_debt",
  "DevNorm.method_step_decreases_measure",
  "DevNorm.env_failure_blocks_apply_fix"
]

end DevNorm
