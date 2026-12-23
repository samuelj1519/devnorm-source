import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";
import { git, gitBuffer, gitOrThrow } from "../shared/git.ts";
import { sha256Bytes } from "../shared/hash.ts";
import { readPlanSet } from "./plan.ts";
import { reviewScope } from "./review.ts";
import { readableTaskSchema, resolveStateDir } from "./state.ts";
import { reviewCandidates, type Review } from "./tasks.ts";

export type ResolvedReviews = Map<
  string,
  { resolvedBy: string; count: number }
>;

export interface DeliverySubject {
  cwd: string;
  candidateTree: string;
  candidateHeadSha: string;
  baseSha: string | null;
  combinedTree?: string | undefined;
  sourceRef?: string | string[] | undefined;
  explicitTaskId?: string | undefined;
  requiredTasks?: readonly string[] | undefined;
  requireReview?: boolean | undefined;
  stateDir?: string | undefined;
  resolvedReviews?: ResolvedReviews;
}
export interface Route {
  facts_fingerprint?: string | null;
  tier: "direct" | "formal";
  task_id: string;
  summary: string | null;
  route_revision: number;
  prior_review_required: number;
  review_required: number;
  plan_sha256: string | null;
  plan_source: string | null;
}
export function priorEvidence(db: Database, route: Route) {
  const rows = db
    .query(
      `
    SELECT p.id, p.verdict, p.reviewer_session, p.route_revision, p.plan_sha256,
      EXISTS(SELECT 1 FROM (${reviewCandidates}) WHERE task_id=p.task_id AND author_session=p.reviewer_session) contributor
    FROM prior_reviews p WHERE p.task_id=? AND p.reviewer_session IS NOT p.author_session
    ORDER BY p.rowid DESC`,
    )
    .all(route.task_id) as {
    id: string;
    verdict: string;
    reviewer_session: string;
    route_revision: number | null;
    plan_sha256: string | null;
    contributor: number;
  }[];
  const seen = new Set<string>();
  const approvals: string[] = [],
    failures: string[] = [],
    history: string[] = [];
  for (const row of rows) {
    if (
      row.route_revision !== route.route_revision ||
      row.plan_sha256 !== route.plan_sha256 ||
      seen.has(row.reviewer_session)
    ) {
      history.push(row.id);
      continue;
    }
    seen.add(row.reviewer_session);
    if (row.verdict === "FAIL") failures.push(row.id);
    else if (row.verdict === "PASS" && !row.contributor) approvals.push(row.id);
    else history.push(row.id);
  }
  const verdict = !route.prior_review_required
    ? "not_applicable"
    : failures.length
      ? "fail"
      : approvals.length
        ? "pass"
        : "pending";
  return { verdict, approvals, failures, history };
}

function planMatches(s: DeliverySubject, r: Route) {
  // The original programmatic route-only API used no task description or plan.
  if (r.plan_source === "route") return !r.summary && r.plan_sha256 === null;
  if (!r.plan_sha256 || !r.plan_source) return false;
  if (r.plan_source === "external") return /^[0-9a-f]{64}$/.test(r.plan_sha256);
  const set = r.plan_source.startsWith("set:");
  if (!set && !r.plan_source.startsWith("file:")) return false;
  for (const tree of new Set([
    s.candidateTree,
    s.combinedTree ?? s.candidateTree,
  ])) {
    try {
      if (set) {
        if (
          readPlanSet(s.cwd, r.plan_source.slice(4), tree).digest !==
          r.plan_sha256
        )
          return false;
        continue;
      }
      const name = r.plan_source.slice(5);
      if (
        !/^100(644|755) blob /.test(
          gitOrThrow(
            ["ls-tree", "--full-tree", tree, "--", ":(literal)" + name],
            {
              cwd: s.cwd,
            },
          ),
        )
      )
        return false;
      if (
        sha256Bytes(
          gitBuffer(["cat-file", "blob", tree + ":" + name], { cwd: s.cwd }),
        ) !== r.plan_sha256
      )
        return false;
    } catch {
      return false;
    }
  }
  return true;
}
function empty(s: DeliverySubject) {
  return {
    subject: {
      head: s.candidateHeadSha,
      tree: s.candidateTree,
      base: s.baseSha,
      combinedTree: s.combinedTree,
    },
    required: [] as string[],
    planSets: [] as string[],
    failures: [] as string[],
    missing: [] as string[],
    observations: [] as string[],
    approvals: [] as string[],
  };
}
function decide(
  s: DeliverySubject,
  out: ReturnType<typeof empty>,
  db: Database,
) {
  const { cwd, candidateHeadSha: head, candidateTree: tree, baseSha: base } = s;
  const { failures, missing, required, observations, approvals } = out;
  const version = (
    db.query("PRAGMA user_version").get() as { user_version: number }
  ).user_version;
  if (!readableTaskSchema(version)) {
    missing.push(
      "ledger-migration-required: open the original ledger with dn candidate pin before delivery",
    );
    if (version === 5 || version === 6) {
      const known = db
        .query(
          "SELECT id FROM reviews WHERE status='signed' AND verdict='FAIL' AND candidate_tree=?",
        )
        .all(tree) as { id: string }[];
      for (const r of known)
        failures.push("candidate-has-failed-review:" + r.id);
    }
    return;
  }
  const { ids, anonymous, detached, everyone, eligible, reviews, resolution } =
    reviewScope(db, s);
  for (const task of detached)
    missing.push(
      "task-reattachment-required:" +
        task +
        " pin --task or register the original plan",
    );
  const groups: (string | null)[] = [...ids];
  if (anonymous || (!groups.length && s.requireReview)) groups.push(null);
  // The brief only exports this task's text. A dispute on the same subject
  // in any task of the delivery still prevents folding.
  const foldable =
    s.resolvedReviews &&
    !reviews.some(
      (r) =>
        groups.includes(r.task) &&
        r.candidate_tree === tree &&
        (!r.head || r.head === head) &&
        (r.verdict === "FAIL" ||
          r.verdict === "PENDING" ||
          r.status === "open"),
    );
  for (const id of groups) {
    const route = (
      id ? db.query("SELECT * FROM task_routes WHERE task_id=?").get(id) : null
    ) as Route | null;
    const rows = reviews.filter((r) => r.task === id);
    const exact = rows.filter((r) => r.candidate_tree === tree);
    const label = id ?? "unbound";
    const planSet = route?.plan_source?.startsWith("set:");
    if (planSet) out.planSets.push(label);
    if (
      id &&
      s.requiredTasks?.includes(id) &&
      (route?.tier !== "formal" || !route.review_required)
    )
      missing.push("required-formal-task-unavailable:" + id);
    if (!route && id && s.explicitTaskId === id && !rows.length)
      missing.push("unknown-task:" + id);
    if (
      !route?.review_required &&
      !route?.prior_review_required &&
      !s.requireReview &&
      !rows.length
    )
      continue;
    required.push(label);
    if (route?.prior_review_required) {
      const prior = priorEvidence(db, route);
      if (prior.verdict === "fail") failures.push("failed-prior-review:" + id);
      if (!prior.approvals.length)
        missing.push("missing-non-author-prior-review:" + id);
    }
    if (
      route &&
      (route.prior_review_required || planSet) &&
      !planMatches(s, route)
    )
      missing.push(
        "plan-mismatch:" +
          id +
          " register and independently review the exact plan",
      );
    const passes = exact.filter(
      (r) => r.status === "signed" && r.verdict === "PASS",
    );
    const matchBase = (r: Review) =>
      base === null ||
      r.base_sha === base ||
      (!route &&
        r.base_explicit === 0 &&
        r.base_sha === head &&
        git(["merge-base", "--is-ancestor", base, head], { cwd }).code === 0);
    const valid = passes.filter(
      (r) =>
        matchBase(r) &&
        r.head === head &&
        (!route || r.route_revision === route.route_revision) &&
        everyone.has(r.candidate_id) &&
        eligible(r, base),
    );
    approvals.push(...valid.map((r) => r.id));
    if (!valid.length) {
      missing.push("missing-non-author-pass-review:" + label + " tree=" + tree);
      if (passes.length && !passes.some(matchBase))
        missing.push("review-base-mismatch:" + label);
      if (passes.some((r) => r.head !== head))
        missing.push("review-head-mismatch:" + label);
    }
    for (const r of rows) {
      if (
        r.status !== "signed" ||
        (r.verdict !== "FAIL" && r.verdict !== "PENDING")
      )
        continue;
      const same = r.candidate_tree === tree && (!r.head || r.head === head);
      if (!same && !id && r.candidate_tree !== tree) continue;
      if (
        !same &&
        valid.some((v) => {
          const proof = resolution(v.id, r.id);
          if (!proof) return false;
          if (
            foldable &&
            id &&
            id === s.explicitTaskId &&
            proof.resolvedBy === v.id
          )
            s.resolvedReviews?.set(r.id, proof);
          return true;
        })
      )
        continue;
      if (r.verdict === "FAIL")
        failures.push("candidate-has-failed-review:" + r.id);
      else missing.push("review-pending-for-candidate:" + r.id);
    }
    if (valid.length)
      observations.push(
        label + " approved by " + valid.map((v) => v.id).join(","),
      );
  }
}
export function evaluateDelivery(s: DeliverySubject, snapshot?: Database) {
  const out = empty(s);
  try {
    if (snapshot) decide(s, out, snapshot);
    else {
      const file = path.join(
        resolveStateDir(s.cwd, s.stateDir),
        "state.sqlite",
      );
      if (existsSync(file)) {
        const db = new Database(file, { readonly: true });
        try {
          db.transaction(() => decide(s, out, db))();
        } finally {
          db.close();
        }
      } else if (s.requireReview || s.explicitTaskId || s.requiredTasks?.length)
        out.missing.push("missing-non-author-pass-review: no ledger");
    }
  } catch (e) {
    out.missing.push("ledger-unavailable:" + String(e));
  }
  const verdict: "pass" | "pending" | "fail" = out.failures.length
    ? "fail"
    : out.missing.length
      ? "pending"
      : "pass";
  return { ...out, verdict };
}
