import { sha256Bytes } from "../shared/hash.ts";
import type {
  GateSpec,
  ProtocolSpec,
  RouteRow,
  RuleSpec,
  SpecIr,
} from "./schema.ts";

export interface RouteFacts {
  known: boolean;
  reversible: boolean;
  bounded: boolean;
  contractChange: boolean;
  coreProduct: boolean;
  guaranteeChange: boolean;
}

export function evaluateRouteModel(facts: RouteFacts): {
  needsPriorReview: boolean;
  route: "direct" | "formal";
} {
  const needsPriorReview =
    !facts.known ||
    !facts.reversible ||
    facts.coreProduct ||
    facts.guaranteeChange;
  const isDirect =
    facts.known &&
    facts.reversible &&
    facts.bounded &&
    !facts.contractChange &&
    !facts.coreProduct &&
    !facts.guaranteeChange;
  return {
    needsPriorReview,
    route: isDirect ? "direct" : "formal",
  };
}

function buildRouteTable(): RouteRow[] {
  const bools = [false, true] as const;
  const rows: RouteRow[] = [];
  for (const known of bools) {
    for (const reversible of bools) {
      for (const bounded of bools) {
        for (const contractChange of bools) {
          for (const coreProduct of bools) {
            for (const guaranteeChange of bools) {
              const facts: RouteFacts = {
                known,
                reversible,
                bounded,
                contractChange,
                coreProduct,
                guaranteeChange,
              };
              rows.push({
                ...facts,
                ...evaluateRouteModel(facts),
              });
            }
          }
        }
      }
    }
  }
  return rows;
}

export const ROUTE_TABLE: RouteRow[] = buildRouteTable();

export const RULES: RuleSpec[] = [
  {
    id: "simple-route",
    version: 6,
    sectionPath: "standard/2-workflow.md",
    en: "Confirm user task, expected improvement, and allowed impact first. Mandatory prior-review changes—including reversible contract-preserving core-journey changes—route to formal. Only known, reversible, bounded, contract- and guarantee-preserving tasks with an effective outcome check take the direct route. Escalate demonstrated regressions or repeated failed repairs to formal; environment failures consume budget and remain pending.",
    appliesSummary:
      "Every incoming task before editing code or running side-effecting operations.",
    requiredGuards: ["priorReview"],
    cards: ["prior-review", "implement"],
  },
  {
    id: "prior-design-review",
    version: 6,
    sectionPath: "standard/2-workflow.md",
    en: "Material changes to core journeys, commitments, authority or trust, shared writes or transaction order, data integrity, migration or recovery, and irreversible real effects require formal review before implementation. A fresh non-author session checks the exact plan, architecture, applicable models and tests. Require all four conditions. The task fits product principles, evidence supports assumptions and trade-offs with approvals in place, business cases cover allow, deny, failure and recovery, and critical behaviors have independent expectations and staged checks. Halt dependent work on gaps. Reuse applicable approval only for the same task and unchanged plan. Register and review changes again.",
    appliesSummary:
      "Formal tasks triggered by coreProduct, unknown, irreversible, or guaranteeChange.",
    requiredGuards: ["priorReview"],
    cards: ["design", "prior-review"],
  },
  {
    id: "test-protection",
    version: 5,
    sectionPath: "standard/2-workflow.md",
    en: "Never delete or weaken tests to pass. Check staged and committed diffs. For assertion-only additions on simple tasks, the author demonstrates detection of the target error. Formal reviewers check the reason and protection for each change. Pause deletions, renames, assertion reductions, new skips, joint source and existing assertion edits, expectation changes or weaker safeguards. Obtain owner approval of the exact diff, rationale, replacement protection and recovery. An independent test or tool owner verifies or implements it. Submit spec, implementation, tests and exception together for independent review.",
    appliesSummary:
      "Staged changes via `dn gate commit` or `dn guard tests`. Use `dn guard tests --base REF` for a range.",
    requiredGuards: ["currentProof"],
    cards: ["implement", "tdd"],
  },
  {
    id: "formal-review-gate",
    version: 5,
    sectionPath: "standard/2-workflow.md",
    en: "A non-author reviewer in a fresh session checks the exact candidate on a clean copy and personally runs critical paths. Verdict precedence: FAIL (known mandatory failure, still listing gaps) > PENDING (no known failure, missing evidence) > PASS. No retained contributor may sign. If reviewer-authored code or assertions enter the candidate, hand off sign-off to another non-author.",
    appliesSummary: "All formal tasks before acceptance or target integration.",
    requiredGuards: ["independentReview", "currentProof"],
    cards: ["review", "verify"],
  },
  {
    id: "integration-trusted-full",
    version: 5,
    sectionPath: "standard/2-workflow.md",
    en: "Before updating any integration target (merge, cherry-pick, rebase, squash, direct commit or direct push), verify authority and a trusted full verification bound to the exact (target base, candidate) combination. Check applicable prior approvals and independent reviews for every formal task. Repeat review and verification when the base or candidate advances.",
    appliesSummary:
      "Any write to an integration target (`commitTarget`, `pushTarget`, `merge`, `publish`).",
    requiredGuards: [
      "authorized",
      "trustedFull",
      "currentProof",
      "priorReview",
      "independentReview",
    ],
    cards: ["close"],
  },
  {
    id: "production-recovery",
    version: 3,
    sectionPath: "standard/2-workflow.md",
    en: "Any operation altering production behavior, data, or external effects requires pinned artifacts, authorization, rollout scope, observation window, stop criteria, and rehearsed recovery beforehand. On stop criteria, missing evidence, or unknown outcome, halt rollout and query read-only state before rollback or forward fix. Track delivery, service verification, user task completion, and observed value separately.",
    appliesSummary:
      "Production deployments, rollouts, and post-incident recovery.",
    requiredGuards: ["authorized"],
    cards: ["verify", "incident"],
  },
  {
    id: "git-delivery",
    version: 5,
    sectionPath: "standard/2-workflow.md",
    en: "Commit, integrate, tag, push, and install require separate authorization. Task commits check exact staged trees; target updates require trusted full verification of the combined tree; remote pushes are atomic. Read back each pushed ref at its destination. For annotated tags check both the tag object and peeled commit SHA. Preview and preview retries are read-only. Resume the original operation, mode and targets. Query unknown results without resending. Enforce exact old values and fast-forward checks at write time.",
    appliesSummary: "All Git commit, merge, tag, and remote push operations.",
    requiredGuards: ["authorized", "trustedFull"],
    cards: ["close"],
  },
  {
    id: "bounded-dispatch",
    version: 4,
    sectionPath: "standard/2-workflow.md",
    en: "For automated dispatch and metric optimization, a controller atomically claims work and reserves shared budget by project, original task, cause and target. Duplicate notifications trigger no extra calls. Funding and authority are independent. Stop paid work on unknown cost or unknown or insufficient funds. Retain uncertain reservations and query the original operation ID. Retry only with authority and funding plus confirmed absence or a valid original idempotency key. Establish strict task success before comparing efficiency and include failures and rework in cost. Register prevention on a second occurrence.",
    appliesSummary:
      "Multi-agent dispatch, metric-driven retries, and periodic prevention checks.",
    requiredGuards: ["authorized"],
    cards: ["metrics", "incident"],
  },
];

export const GATES: GateSpec[] = [
  {
    op: "commitTask",
    needsTrustedFull: false,
    requires: ["authorized", "stagedQuickCheck", "testGuard"],
    ruleId: "git-delivery",
  },
  {
    op: "pushTask",
    needsTrustedFull: false,
    requires: ["authorized", "remoteReadback"],
    ruleId: "git-delivery",
  },
  {
    op: "commitTarget",
    needsTrustedFull: true,
    requires: [
      "authorized",
      "priorReviewIfRequired",
      "independentReviewIfFormal",
      "trustedFull(base,candidate)",
      "testGuard",
    ],
    ruleId: "integration-trusted-full",
  },
  {
    op: "pushTarget",
    needsTrustedFull: true,
    requires: [
      "authorized",
      "priorReviewIfRequired",
      "independentReviewIfFormal",
      "trustedFull(base,candidate)",
      "testGuard",
      "remoteReadback",
    ],
    ruleId: "integration-trusted-full",
  },
  {
    op: "merge",
    needsTrustedFull: true,
    requires: [
      "authorized",
      "priorReviewIfRequired",
      "independentReviewIfFormal",
      "trustedFull(base,candidate)",
      "testGuard",
    ],
    ruleId: "integration-trusted-full",
  },
  {
    op: "publish",
    needsTrustedFull: true,
    requires: [
      "authorized",
      "priorReviewIfRequired",
      "independentReviewIfFormal",
      "trustedFull(base,candidate)",
      "testGuard",
      "annotatedOrSignedTag",
      "exactOldRefs",
      "fastForward",
      "atomicPush",
      "twoRepoReadback",
    ],
    ruleId: "git-delivery",
  },
  {
    op: "install",
    needsTrustedFull: false,
    requires: ["authorized", "verifiedArtifactHash"],
    ruleId: "git-delivery",
  },
];

export const OPTIONAL_PROTOCOLS: ProtocolSpec[] = [
  {
    id: "ReleaseRefs",
    specFile: "spec/protocols/ReleaseRefs.tla",
    cfgFile: "spec/protocols/ReleaseRefs.cfg",
    specification: "Spec",
    constants: [
      {
        name: "DisabledGuard",
        value: '"none"',
      },
    ],
    invariants: [
      "PreserveForeign",
      "ExactReceipt",
      "KitFollowsSource",
      "AtMostOncePerRepo",
      "PreviewReadOnly",
      "PinnedTarget",
      "SameOperation",
      "OnlySafeRetry",
    ],
    properties: ["EventuallyTerminal"],
    mutationInvariants: {
      noSourceLease: "PreserveForeign",
      noKitLease: "PreserveForeign",
      kitBeforeSource: "KitFollowsSource",
      noMode: "PreviewReadOnly",
      noTarget: "PinnedTarget",
      noOpId: "SameOperation",
      noReadback: "ExactReceipt",
      blindRetry: "OnlySafeRetry",
    },
    mutatedGuards: [
      "noSourceLease",
      "noKitLease",
      "kitBeforeSource",
      "noMode",
      "noTarget",
      "noOpId",
      "noReadback",
      "blindRetry",
    ],
  },
  {
    id: "Retry",
    specFile: "spec/protocols/Retry.tla",
    cfgFile: "spec/protocols/Retry.cfg",
    specification: "Spec",
    constants: [
      {
        name: "DisabledGuard",
        value: '"none"',
      },
    ],
    invariants: [
      "OnlySafeRetry",
      "AtMostOneEffect",
      "EveryRequestFunded",
      "HoldOriginal",
      "AbsencePreserved",
      "NewIdAfterResult",
    ],
    properties: ["EventuallyTerminal"],
    mutatedGuards: [
      "staleAbsence",
      "expiredKey",
      "unknownCost",
      "freeRetry",
      "releaseOnRetry",
      "forgetAbsent",
      "newIdWhileUnknown",
    ],
  },
];

export const TASK_MODEL_SAMPLES = {
  unsigned: false,
  signed: true,
  revised: false,
  authorA: false,
  authorB: false,
  independent: true,
  newBase: false,
  newPlan: false,
  reapproved: true,
} satisfies Record<string, boolean>;

export const STAGE_MODEL_SAMPLES = {
  optionalFailure: "pass",
  wrongStage: "pending",
  activated: "pass",
  unmappedMissing: "pending",
  stale: "pending",
  indirect: "pending",
  duplicate: "pending",
  failureWithGap: "fail",
  failureLast: "fail",
} satisfies Record<string, "pass" | "pending" | "fail">;

const SPEC_IR: SpecIr = {
  schemaVersion: 1,
  routeTable: ROUTE_TABLE,
  taskSamples: TASK_MODEL_SAMPLES,
  stageSamples: STAGE_MODEL_SAMPLES,
  rules: RULES,
  gates: GATES,
  protocols: OPTIONAL_PROTOCOLS,
};

export function getSpecIr(): SpecIr {
  return SPEC_IR;
}

export function computeSpecHash(): string {
  return sha256Bytes(JSON.stringify(SPEC_IR));
}

export function renderGatesJson(): string {
  return JSON.stringify({ schemaVersion: 1, gates: GATES }, null, 2) + "\n";
}

export function renderDecisionMarkdown(): string {
  const directCount = ROUTE_TABLE.filter((r) => r.route === "direct").length;
  const formalCount = ROUTE_TABLE.length - directCount;
  const priorCount = ROUTE_TABLE.filter((r) => r.needsPriorReview).length;
  return [
    "<!-- GENERATED FROM src/spec/rules.ts -->",
    "# DevNorm Routing Decision Table",
    "",
    `Exhaustively verified over all **${ROUTE_TABLE.length}** fact combinations in \`src/spec/rules.ts\`: **${directCount}** direct, **${formalCount}** formal (**${priorCount}** require mandatory non-author prior design review).`,
    "",
    "| Condition | Prior Design Review | Route | Required Guards |",
    "| --- | --- | --- | --- |",
    "| `known ∧ reversible ∧ bounded ∧ ¬contractChange ∧ ¬coreProduct ∧ ¬guaranteeChange` | No | `direct` | `currentProof`, `authorized` (+ `trustedFull` if target write) |",
    "| `¬known ∨ ¬reversible ∨ coreProduct ∨ guaranteeChange` | **Mandatory (non-author)** | `formal` | `priorReview`, `currentProof`, `independentReview`, `authorized` (+ `trustedFull` if target write) |",
    "| `known ∧ reversible ∧ ¬coreProduct ∧ ¬guaranteeChange ∧ (¬bounded ∨ contractChange)` | Conditional | `formal` | `currentProof`, `independentReview`, `authorized` (+ `trustedFull` if target write) |",
    "",
  ].join("\n");
}
