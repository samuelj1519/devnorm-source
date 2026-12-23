import type { Database } from "bun:sqlite";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { git, resolveGitRepoRoot } from "../shared/git.ts";
import { sha256File } from "../shared/hash.ts";
import {
  evaluateDelivery,
  priorEvidence,
  type DeliverySubject,
  type ResolvedReviews,
  type Route,
} from "./delivery.ts";
import { mergeTreeFor } from "./gates.ts";
import { healthTaskSummary } from "./health-measures.ts";
import type { HandoffState } from "./handoff.ts";
import { readPlanSet } from "./plan.ts";
import { repairHistory, summarizeRepairs } from "./repair.ts";
import { isReadOnlyTask, registeredCards, specialistCards } from "./route.ts";
import { readableTaskSchema, registeredProject } from "./state.ts";
import { sourceRef } from "./tasks.ts";

export interface ViewInput {
  cwd: string;
  head: string | null;
  matched: boolean;
  resolvedReviews?: ResolvedReviews | undefined;
  taskId: string;
  report?:
    | {
        resolveSubject: (
          ref: string | null,
          route: Route | null,
        ) => DeliverySubject | undefined;
        failures: string[];
        missing: string[];
      }
    | undefined;
}

function workingPlan(root: string, route: Route) {
  let behaviors: ReturnType<typeof readPlanSet>["behaviors"];
  function status() {
    if (route.plan_source === "external") return "external";
    try {
      if (route.plan_source?.startsWith("set:")) {
        const plan = readPlanSet(root, route.plan_source.slice(4));
        if (plan.digest !== route.plan_sha256) return "changed";
        behaviors = plan.behaviors;
        return "matched";
      }
      if (!route.plan_source?.startsWith("file:"))
        return route.prior_review_required ? "unbound" : "not_applicable";
      const name = route.plan_source.slice(5);
      const file = path.resolve(root, name);
      if (
        !name.startsWith("../") &&
        path.relative(root, file) === name &&
        realpathSync(file) === file &&
        statSync(file).isFile() &&
        sha256File(file) === route.plan_sha256
      )
        return "matched";
    } catch {
      /* Missing or unreadable original. */
    }
    return "changed";
  }
  return { planStatus: status(), behaviors };
}

function readTargets(db: Database, route: Route) {
  const rows = db
    .query(
      `SELECT t.target_ref targetRef, t.endpoint, t.base_sha baseSha, t.receipt
    FROM task_targets t WHERE task_id=? ORDER BY endpoint='local' DESC,target_ref,endpoint`,
    )
    .all(route.task_id) as {
    targetRef: string;
    endpoint: string;
    baseSha: string | null;
    receipt: string | null;
  }[];
  return rows.map(({ receipt: raw, ...target }) => {
    if (raw === null) return { ...target, status: "unknown", receipt: null };
    const receipt = JSON.parse(raw) as {
      taskId: string;
      targetRef: string;
      endpoint: string;
      revision: number;
      base: string;
      candidateId: string;
      landed: string;
      at: string;
      cancel: boolean;
    };
    if (
      receipt.taskId !== route.task_id ||
      receipt.revision !== route.route_revision ||
      receipt.targetRef !== target.targetRef ||
      receipt.endpoint !== target.endpoint ||
      typeof receipt.cancel !== "boolean" ||
      !receipt.at ||
      !receipt.landed ||
      !db
        .query("SELECT 1 FROM candidates WHERE id=? AND task_id=?")
        .get(receipt.candidateId, route.task_id)
    )
      throw new Error("task-receipt-mismatch");
    return {
      ...target,
      status: receipt.cancel ? "cancelled" : "landed",
      receipt,
    };
  });
}

function step<A extends string>(action: A, role: string, instruction: string) {
  return { action, role, instruction };
}

export function taskView(input: ViewInput, state: HandoffState, db?: Database) {
  const { cwd, taskId, head, report } = input;
  const version = db?.query("PRAGMA user_version").get() as
    { user_version: number } | undefined;
  const readable = db && readableTaskSchema(version?.user_version);
  const route = readable
    ? (db
        .query("SELECT * FROM task_routes WHERE task_id=?")
        .get(taskId) as Route | null)
    : null;
  const targets = route && db ? readTargets(db, route) : [];
  const priorReview = route && db ? priorEvidence(db, route) : null;
  const root = resolveGitRepoRoot(cwd) ?? cwd;
  const projectId = db ? registeredProject(cwd) : null;
  const scope =
    route?.tier !== "formal" ||
    !!db
      ?.query(
        "SELECT 1 FROM task_scopes WHERE task_id=? AND source_ref=? AND (worktree=? OR ?=1)",
      )
      .get(taskId, sourceRef(cwd), root, Number(!!projectId));
  const { planStatus, behaviors } =
    route && scope ? workingPlan(root, route) : { planStatus: "unknown" };
  const planVerified =
    planStatus === "matched" || planStatus === "not_applicable";
  const candidate =
    state.latestCandidate?.taskId === taskId ? state.latestCandidate : null;
  const local = targets.filter((t) => t.endpoint === "local");
  const target = local.length === 1 ? local[0] : null;
  const ref = target?.receipt?.base ?? target?.targetRef ?? null;
  const reportSubject = report?.resolveSubject(ref, route);
  const failures = [...(report?.failures ?? [])],
    missing = [...(report?.missing ?? [])];
  const base = report
    ? (reportSubject?.baseSha ?? null)
    : ref
      ? git(["rev-parse", "--verify", ref + "^{commit}"], {
          cwd,
        }).stdout.trim() || null
      : null;
  const current = scope && input.matched;
  const resolvedReviews: ResolvedReviews | null =
    input.resolvedReviews &&
    current &&
    base &&
    planVerified &&
    !state.error &&
    route?.tier === "formal"
      ? input.resolvedReviews
      : null;
  const subject: DeliverySubject | undefined = report
    ? reportSubject
    : scope && candidate && head
      ? {
          cwd: root,
          explicitTaskId: taskId,
          ...(resolvedReviews && { resolvedReviews }),
          candidateHeadSha: head,
          candidateTree: current
            ? candidate.stagedTree
            : git(["rev-parse", "HEAD^{tree}"], { cwd }).stdout.trim(),
          baseSha: base,
        }
      : undefined;
  if (!report && subject && base && head && base !== head) {
    if (current && candidate?.headTree !== subject.candidateTree) {
      missing.push("uncommitted-candidate");
    } else {
      const merged = mergeTreeFor(root, base, head);
      if ("error" in merged) missing.push(merged.error);
      else subject.combinedTree = merged.tree;
    }
  }
  const evidence = subject && db ? evaluateDelivery(subject, db) : null;
  if (evidence) {
    failures.push(...evidence.failures);
    missing.push(...evidence.missing);
  }
  if (!readable || state.error)
    missing.push(
      state.error ?? (db ? "ledger-migration-required" : "missing-ledger"),
    );
  else if (!route) missing.push("unknown-task:" + taskId);
  if (!scope) missing.push("verify-task-worktree:" + taskId);
  if (!planVerified && route && scope)
    missing.push("working-plan-" + planStatus + ":" + taskId);
  if (!evidence) {
    if (priorReview?.verdict === "fail")
      failures.push("failed-prior-review:" + taskId);
    if (priorReview?.verdict === "pending")
      missing.push("missing-non-author-prior-review:" + taskId);
  }
  if (!candidate && route?.review_required)
    missing.push("candidate-not-pinned");
  if (candidate && !current && scope && !report)
    missing.push("candidate-changed");
  if (candidate && !base) missing.push("verify-target-base");
  for (const row of state.reviews) {
    row.historical =
      (!current && !report) ||
      row.headSha !== subject?.candidateHeadSha ||
      row.tree !== subject?.candidateTree ||
      row.routeRevision !== route?.route_revision ||
      row.baseSha !== subject?.baseSha;
  }
  if (
    resolvedReviews &&
    (missing.some((m) => !m.startsWith("review-pending-for-candidate:")) ||
      failures.some((f) => !f.startsWith("candidate-has-failed-review:")) ||
      state.reviews.some(
        (r) =>
          r.tree === subject?.candidateTree &&
          (!r.headSha || r.headSha === subject?.candidateHeadSha) &&
          (r.verdict === "FAIL" ||
            r.verdict === "PENDING" ||
            r.status === "open"),
      ))
  )
    resolvedReviews.clear();
  const rework = state.reviews.filter(
    (r) =>
      r.taskId === taskId &&
      failures.includes("candidate-has-failed-review:" + r.id),
  );
  const observations =
    new Set(rework.map((r) => r.headSha + ":" + r.tree)).size > 1
      ? [
          "Review failures persist across candidates. Compare behavior and causes using the original review IDs.",
        ]
      : [];
  const hasReceipt = targets.some((t) => t.receipt);
  function next() {
    if (state.openOps.length)
      return step(
        "query_operation",
        "Implementer",
        "Keep the reservation. Do not repeat the operation. Run a read-only lookup for " +
          state.openOps.map((o) => o.opId).join(", "),
      );
    if (!readable || state.error)
      return step(
        "restore_ledger",
        "Coordinator",
        "Verify the original project, restore its ledger association and confirm the version.",
      );
    if (!route || (!scope && !hasReceipt))
      return step(
        "verify_registration",
        "Coordinator",
        "Check the registered revision on the original project and task branch.",
      );
    if (isReadOnlyTask(route.summary))
      return step(
        "read_only",
        "Implementer",
        "Limit the investigation to the original read-only request. Confirm authority and reassess the scope before making changes.",
      );
    if (planStatus === "changed" || planStatus === "unbound")
      return hasReceipt
        ? step(
            "new_task",
            "Coordinator",
            "Open a linked task for the new plan. Keep outstanding obligations on the original task.",
          )
        : step(
            "revise_plan",
            "Implementer",
            "Register the exact plan again under the original ID and complete any required prior review.",
          );
    if (failures.length)
      return step(
        "repair",
        "Implementer",
        "Resolve failures first. Supply missing evidence and request an independent review.",
      );
    if (planStatus === "external")
      return step(
        "verify_plan",
        "Independent reviewer",
        "Check the original external plan, its version and digest.",
      );
    if (hasReceipt)
      return targets.some((t) => !t.receipt)
        ? step(
            "confirm_target",
            "Release owner",
            "Look up receipts for unconfirmed targets using only the original operation.",
          )
        : step(
            "accounted",
            "Coordinator",
            "Check reconciliation and cancellation records for each target. Verify activation and the user outcome separately.",
          );
    if (priorReview?.verdict === "pending")
      return step(
        "prior_review",
        "Independent reviewer",
        "Independently review the registered revision of the original plan.",
      );
    if (!candidate && !head)
      return step(
        "verify_registration",
        "Coordinator",
        "Check the original task branch and baseline.",
      );
    if (!candidate)
      return step(
        "implement",
        "Implementer",
        "Implement within the original authorization and pin the candidate.",
      );
    if (
      !current &&
      (!report || subject?.candidateHeadSha !== candidate.headSha)
    )
      return step(
        "pin_candidate",
        "Implementer",
        "Pin the candidate again and request independent review against the current baseline.",
      );
    if (
      evidence?.missing.some((m) =>
        m.startsWith("plan-mismatch:" + taskId + " "),
      )
    )
      return step(
        "verify_plan",
        "Implementer",
        "Check the plan path and contents in both candidate and combined trees. If the plan changed, register it again under the original ID and repeat prior review.",
      );
    if (candidate && !base)
      return step(
        "verify_base",
        "Coordinator",
        "Check the baseline of each target and verify each combination separately.",
      );
    if (missing.length)
      return step(
        "review",
        "Independent reviewer",
        "Supply evidence for the exact baseline and review the candidate.",
      );
    return step(
      "verify_combination",
      "Integration owner",
      "Run dn gate integrate against the exact baseline. Check authorization and each target receipt separately.",
    );
  }
  const instruction = next();
  const cards = {
    query_operation: ["incident"],
    restore_ledger: ["incident"],
    verify_registration: ["design"],
    read_only: route?.tier === "formal" ? ["design"] : [],
    revise_plan: ["design"],
    new_task: ["design"],
    verify_plan: ["design", "prior-review"],
    prior_review: ["prior-review", "design"],
    implement: ["implement"],
    pin_candidate: ["implement"],
    review: ["review", "verify"],
    repair:
      priorReview?.verdict === "fail"
        ? ["design", "prior-review"]
        : ["debug", "verify"],
    verify_combination: ["verify", "close"],
    confirm_target: ["incident", "close"],
    accounted: ["close"],
    verify_base: ["review", "close"],
  };
  const registered = registeredCards(route?.facts_fingerprint);
  const activeCards = cards[instruction.action];
  if (
    instruction.action === "read_only" ||
    activeCards.some((id) =>
      ["design", "implement", "debug", "review"].includes(id),
    )
  )
    activeCards.push(...specialistCards(registered ?? []));
  const health =
    route && scope && db ? healthTaskSummary(db, taskId) : undefined;
  const repair =
    route && scope && db && version?.user_version === 8
      ? summarizeRepairs(repairHistory(db, taskId))
      : undefined;
  return {
    ...instruction,
    ...(health &&
    (health.history === "unknown" ||
      health.pending.length ||
      health.findings.length)
      ? { health }
      : {}),
    cards: registered,
    ...(route &&
      !registered && { cardSource: "original-route-receipt-required" }),
    currentCards: [...new Set(activeCards)],
    ...(behaviors && { behaviors }),
    ...(repair && { repair }),
    projectId,
    taskId,
    taskRoutePersisted: readable ? !!route : null,
    summary: route?.summary ?? null,
    routeRevision: route?.route_revision ?? null,
    planSha256: route?.plan_sha256 ?? null,
    planSource: route?.plan_source ?? null,
    planStatus,
    priorReview: priorReview && {
      ...priorReview,
      applicable: !!route?.prior_review_required && planVerified && scope,
    },
    rework: rework.map((r) => r.id),
    failures: [...new Set(failures)],
    missing: [...new Set(missing)],
    targets,
    evidence,
    observations,
  };
}

export function layers(
  resume: ReturnType<typeof taskView> | null,
  verdict?: string,
) {
  const targets = resume?.targets ?? [];
  function endpoint(local: boolean) {
    const states = new Set(
      targets
        .filter((t) => (t.endpoint === "local") === local)
        .map((t) => t.status),
    );
    if (!states.size) return targets.length ? "not_applicable" : "unknown";
    return states.size === 1 ? [...states][0] : "mixed";
  }
  return {
    candidate:
      verdict ??
      (resume?.failures.length
        ? "fail"
        : resume?.missing.length
          ? "pending"
          : (resume?.evidence?.verdict ?? "not_run")),
    combination:
      resume?.evidence || verdict || !resume?.routeRevision
        ? "unknown"
        : "not_run",
    local: endpoint(true),
    remote: endpoint(false),
    activation: "unknown",
    userTask: "unknown",
    benefit: "unknown",
  };
}
