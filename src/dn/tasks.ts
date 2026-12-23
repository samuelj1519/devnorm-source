import type { Database } from "bun:sqlite";
import {
  git,
  resolveGitRepoRoot,
  resolvePushRemoteUrl,
} from "../shared/git.ts";
import { sha256Bytes } from "../shared/hash.ts";

export function sourceRef(cwd: string) {
  return git(["symbolic-ref", "-q", "HEAD"], { cwd }).stdout.trim() || "HEAD";
}
export function endpointId(cwd: string, remote?: string) {
  if (!remote) return "local";
  const target = resolvePushRemoteUrl(cwd, remote);
  if (!target.ok) throw new Error(target.error);
  return sha256Bytes(target.url);
}
export function attachScope(db: Database, cwd: string, id: string) {
  db.query("INSERT OR IGNORE INTO task_scopes VALUES(?,?,?)").run(
    id,
    resolveGitRepoRoot(cwd) ?? cwd,
    sourceRef(cwd),
  );
}
export function registerTargets(
  db: Database,
  cwd: string,
  id: string,
  target?: string,
  remote?: string,
) {
  const existing = db
    .query("SELECT 1 FROM task_targets WHERE task_id=?")
    .get(id);
  if (existing && !target && !remote) return;
  const ref = target ?? "refs/heads/main";
  if (
    !ref.startsWith("refs/heads/") ||
    git(["check-ref-format", ref], { cwd }).code !== 0
  )
    throw new Error("invalid-target-ref");
  const base =
    git(["rev-parse", "--verify", ref + "^{commit}"], { cwd }).stdout.trim() ||
    null;
  const insert = db.query(
    "INSERT OR IGNORE INTO task_targets(task_id,target_ref,endpoint,base_sha) VALUES(?,?,?,?)",
  );
  insert.run(id, ref, "local", base);
  if (remote) {
    const target = resolvePushRemoteUrl(cwd, remote);
    if (!target.ok) throw new Error(target.error);
    const result = git(["ls-remote", "--", target.url, ref], { cwd });
    if (result.code !== 0) throw new Error("target-base-unreadable");
    const old = result.stdout
      .trim()
      .split("\n")
      .map((row) => row.split("\t"))
      .find(([, name]) => name === ref)?.[0];
    insert.run(id, ref, sha256Bytes(target.url), old ?? base);
  }
}
export function activeTasks(
  db: Database,
  cwd: string,
  ref = sourceRef(cwd),
  acrossWorktrees = false,
) {
  const rows = db
    .query(
      `SELECT DISTINCT s.task_id FROM task_scopes s JOIN task_targets t USING(task_id)
    WHERE t.receipt IS NULL AND s.source_ref=? AND (s.worktree=? OR ?=1) ORDER BY s.task_id`,
    )
    .all(ref, resolveGitRepoRoot(cwd) ?? cwd, Number(acrossWorktrees)) as {
    task_id: string;
  }[];
  return rows.map((r) => r.task_id);
}
export function routeRevision(db: Database, id: string | null) {
  return (
    (
      db
        .query("SELECT route_revision FROM task_routes WHERE task_id=?")
        .get(id) as { route_revision: number } | null
    )?.route_revision ?? null
  );
}
// Keep every task named at pin, review open or handoff. Only a candidate
// with no assignments is unbound. Let reviewScope (review.ts) decide the
// range: landing a contribution can permit a new, unrelated review without
// making an old signature independent. Replay both and the late binding:
// bun test tests/task-{delivery,resume}.test.ts -t 'a previous unbound author|advancing main cannot revive|at review open'
export const reviewCandidates = `
  SELECT c.id,c.head_sha,c.head_tree,c.staged_tree,c.author_session,b.task_id
  FROM candidates c LEFT JOIN (
    SELECT id,task_id FROM candidates WHERE task_id IS NOT NULL
    UNION
    SELECT r.candidate_id,m.task_id FROM reviews r JOIN review_meta m ON m.review_id=r.id
      WHERE m.task_id IS NOT NULL
    UNION
    SELECT candidate_id,task_id FROM review_disqualifications WHERE task_id IS NOT NULL
  ) b ON b.id=c.id`;

// Include legacy transfers only when the detailed record is absent.
export const reviewHandoffs = `
  SELECT h.review_id,h.reviewer_session,h.candidate_id,h.candidate_tree,
    COALESCE(h.candidate_head_sha,c.head_sha,'') AS candidate_head_sha,c.head_tree,
    h.base_sha,COALESCE(c.task_id,h.recorded_task) AS task_id,
    h.changed_paths_json,h.patch_ids_json,h.file_blobs_json,h.added_lines_json
  FROM (
    SELECT review_id,reviewer_session,candidate_id,candidate_tree,candidate_head_sha,
      base_sha,task_id AS recorded_task,changed_paths_json,patch_ids_json,file_blobs_json,added_lines_json
    FROM review_disqualifications
    UNION ALL
    SELECT r.id,r.reviewer_session,r.candidate_id,r.candidate_tree,m.candidate_head_sha,
      r.base_sha,m.task_id,'[]','[]','{}','{}'
    FROM reviews r LEFT JOIN review_meta m ON m.review_id=r.id
    WHERE r.status='handoff_required' AND NOT EXISTS (
      SELECT 1 FROM review_disqualifications d WHERE d.review_id=r.id)
  ) h LEFT JOIN (${reviewCandidates}) c ON c.id=h.candidate_id`;

export function isContributor(
  db: Database,
  id: string | null,
  candidate: string,
  person: string,
  cleared?: boolean,
) {
  const subject = db
    .query("SELECT head_sha,staged_tree FROM candidates WHERE id=?")
    .get(candidate) as { head_sha: string; staged_tree: string } | null;
  if (!subject) return true;
  if (
    db
      .query(
        "SELECT 1 FROM candidates WHERE head_sha=? AND staged_tree=? AND author_session=?",
      )
      .get(subject.head_sha, subject.staged_tree, person)
  )
    return true;
  if (!id) return false;
  if (cleared ?? clearanceWitness(db, id, candidate, person)) return false;
  return !!db
    .query(
      `SELECT 1 FROM (${reviewCandidates}) WHERE task_id=?1 AND author_session=?2
    UNION ALL SELECT 1 FROM prior_reviews WHERE task_id=?1 AND author_session=?2`,
    )
    .get(id, person);
}

export interface Review {
  id: string;
  candidate_id: string;
  candidate_tree: string;
  head: string | null;
  base_sha: string;
  reviewer_session: string;
  status: string;
  verdict: string | null;
  task: string | null;
  route_revision: number | null;
  base_explicit: number | null;
  firstPass: number | null;
  lastSign: number | null;
  gaps_json: string | null;
}

export function reviewHistory(
  db: Database,
  eligible: (review: Review) => boolean,
) {
  const reviews = db
    .query(
      `WITH signatures AS (
      SELECT review_id, MIN(CASE WHEN verdict='PASS' THEN id END) firstPass, MAX(id) latest
      FROM review_events WHERE event_type='sign' GROUP BY review_id
    )
    SELECT r.id,r.candidate_id,r.candidate_tree,r.base_sha,r.reviewer_session,r.status,r.verdict,
    r.gaps_json, s.firstPass, e.id lastSign,
    COALESCE(m.candidate_head_sha,c.head_sha) head, m.base_explicit,m.route_revision,COALESCE(m.task_id,c.task_id) task
    FROM reviews r LEFT JOIN review_meta m ON m.review_id=r.id LEFT JOIN candidates c ON c.id=r.candidate_id
    LEFT JOIN signatures s ON s.review_id=r.id
    LEFT JOIN review_events e ON e.id=s.latest AND e.verdict=r.verdict
      AND e.actor_session=r.reviewer_session AND e.detail=r.gaps_json
    WHERE r.author_session!=r.reviewer_session`,
    )
    .all() as Review[];
  const reviewIndex = new Map(reviews.map((r) => [r.id, r]));
  // Links are inserted once, even if either review ID is signed again.
  // Only a PASS after the current finding can resolve it. Follow inherited
  // links to their original evidence without turning them into direct proof.
  function resolution(passId: string, findingId: string) {
    const finding = reviewIndex.get(findingId);
    if (
      !finding ||
      finding.status !== "signed" ||
      (finding.verdict !== "FAIL" && finding.verdict !== "PENDING")
    )
      return;
    const link = db.query(
      "SELECT evidence FROM review_links WHERE review_id=? AND predecessor=?",
    );
    const seen = new Set<string>();
    let current = reviewIndex.get(passId);
    while (current && !seen.has(current.id)) {
      if (
        current.task !== finding.task ||
        current.status !== "signed" ||
        current.verdict !== "PASS" ||
        !current.lastSign ||
        !finding.lastSign ||
        !current.firstPass ||
        finding.lastSign >= current.firstPass
      )
        return;
      seen.add(current.id);
      const row = link.get(current.id, finding.id) as {
        evidence: string;
      } | null;
      if (!row || !eligible(current)) return;
      try {
        const proof = JSON.parse(row.evidence);
        if (Array.isArray(proof)) {
          const gaps = JSON.parse(finding.gaps_json ?? "null");
          if (
            Array.isArray(gaps) &&
            gaps.every((g) => typeof g === "string") &&
            proof.length === Math.max(1, gaps.length) &&
            proof.every((item) => typeof item === "string" && item.trim())
          )
            return { resolvedBy: current.id, count: gaps.length };
          return;
        }
        current = reviewIndex.get(proof?.inheritedFrom);
      } catch {
        return;
      }
    }
  }

  return { reviews, resolution };
}

export function linkFindings(
  db: Database,
  cwd: string,
  row: {
    id: string;
    task_id: string | null;
    reviewer_session: string;
    candidate_id: string;
    candidate_tree: string;
    candidate_head_sha: string | null;
  },
  history: ReturnType<typeof reviewHistory>,
  resolutions?: Record<string, string[]>,
) {
  if (!row.task_id) return [];
  const old = db
    .query(
      `SELECT r.id,r.reviewer_session,r.gaps_json,r.verdict FROM reviews r JOIN candidates c ON c.id=r.candidate_id JOIN review_meta m ON m.review_id=r.id
    WHERE COALESCE(m.task_id,c.task_id)=? AND r.status='signed' AND r.verdict IN ('FAIL','PENDING')
      AND (c.head_sha!=? OR c.staged_tree!=?) AND r.id!=?
      AND c.rowid < (SELECT rowid FROM candidates WHERE id=?)`,
    )
    .all(
      row.task_id,
      row.candidate_head_sha,
      row.candidate_tree,
      row.id,
      row.candidate_id,
    ) as {
    id: string;
    reviewer_session: string;
    gaps_json: string | null;
    verdict: string;
  }[];
  const links = [];
  for (const key of Object.keys(resolutions ?? {}))
    if (!old.some((r) => r.id === key))
      throw new Error("invalid-predecessor:" + key);
  for (const previous of old) {
    const gaps = JSON.parse(previous.gaps_json ?? "[]");
    const evidence = resolutions?.[previous.id];
    const closed = evidence
      ? []
      : (db
          .query(
            `WITH RECURSIVE lineage(cid) AS (
      SELECT predecessor FROM candidate_lineage WHERE candidate_id=? UNION
      SELECT predecessor FROM candidate_lineage JOIN lineage ON candidate_id=cid)
      SELECT l.review_id,c.head_sha FROM review_links l JOIN reviews pass ON l.review_id=pass.id JOIN candidates c ON pass.candidate_id=c.id JOIN lineage ON cid=c.id
       WHERE l.predecessor=? AND pass.verdict='PASS' AND pass.status='signed'
       AND NOT EXISTS(SELECT 1 FROM review_disqualifications d WHERE d.review_id=pass.id)
       ORDER BY c.rowid ASC,pass.rowid DESC`,
          )
          .all(row.candidate_id, previous.id) as {
          review_id: string;
          head_sha: string;
        }[]);
    const ancestor = closed.find(
      (c) =>
        row.candidate_head_sha &&
        history.resolution(c.review_id, previous.id) &&
        git(
          ["merge-base", "--is-ancestor", c.head_sha, row.candidate_head_sha],
          { cwd },
        ).code === 0,
    );
    if (ancestor) {
      db.query("INSERT OR IGNORE INTO review_links VALUES(?,?,?)").run(
        row.id,
        previous.id,
        JSON.stringify({ inheritedFrom: ancestor.review_id }),
      );
      links.push(previous.id);
      continue;
    }
    const implicit =
      previous.verdict === "FAIL" &&
      old.length === 1 &&
      gaps.length === 0 &&
      previous.reviewer_session === row.reviewer_session;
    if (!implicit && !evidence) continue;
    if (
      evidence &&
      (!Array.isArray(evidence) ||
        evidence.length !== Math.max(1, gaps.length) ||
        evidence.some((e) => typeof e !== "string" || !e.trim()))
    )
      throw new Error("one-evidence-per-gap:" + previous.id);
    db.query("INSERT OR IGNORE INTO review_links VALUES(?,?,?)").run(
      row.id,
      previous.id,
      JSON.stringify(
        evidence ?? ["sole predecessor reviewed again by original reviewer"],
      ),
    );
    links.push(previous.id);
  }
  return links;
}

// Ref names locate unfinished obligations. Losing a locator never settles them.
export function unresolvedScopes(db: Database, cwd: string) {
  const scopes = db
    .query(
      `SELECT r.task_id,s.source_ref FROM task_routes r LEFT JOIN task_scopes s USING(task_id)
   WHERE r.tier='formal' AND (s.source_ref IS NULL OR EXISTS(SELECT 1 FROM task_targets t WHERE t.task_id=r.task_id AND t.receipt IS NULL))`,
    )
    .all() as { task_id: string; source_ref: string | null }[];
  if (!scopes.length) return [];
  const refs = git(["for-each-ref", "--format=%(refname)", "refs/heads/"], {
    cwd,
  });
  if (refs.code !== 0) throw new Error("task-refs-unreadable");
  const known = new Set([...refs.stdout.trim().split("\n"), sourceRef(cwd)]);
  const found = new Set(
    scopes
      .filter((s) => s.source_ref && known.has(s.source_ref))
      .map((s) => s.task_id),
  );
  return [
    ...new Set(
      scopes.filter((s) => !found.has(s.task_id)).map((s) => s.task_id),
    ),
  ];
}

// A removal attests to the work known at that point, including handoffs already linked to this task.
export function clearanceDetail(
  db: Database,
  task: string,
  contributor: string,
  reviewer: string,
  evidence: string,
) {
  const contributions = db
    .query(
      `SELECT 'candidate' AS kind,id,author_session FROM (${reviewCandidates}) WHERE task_id=?1 AND author_session IN (?2,?3)
     UNION ALL SELECT 'prior',id,author_session FROM prior_reviews WHERE task_id=?1 AND author_session IN (?2,?3)
     UNION ALL SELECT 'handoff',review_id,reviewer_session FROM (${reviewHandoffs}) WHERE task_id=?1 AND reviewer_session IN (?2,?3)
     ORDER BY kind,id`,
    )
    .values(task, contributor, reviewer);
  return JSON.stringify([
    contributor,
    sha256Bytes(JSON.stringify([task, reviewer, evidence, contributions])),
  ]);
}

export function clearanceWitness(
  db: Database,
  id: string | null,
  candidate: string,
  person: string,
) {
  if (!id) return null;
  const proof = db
    .query(
      "SELECT reviewer,evidence FROM contributor_clearance WHERE task_id=? AND candidate_id=? AND contributor=?",
    )
    .get(id, candidate, person) as {
    reviewer: string;
    evidence: string;
  } | null;
  if (!proof || proof.reviewer === person) return null;
  const detail = clearanceDetail(
    db,
    id,
    person,
    proof.reviewer,
    proof.evidence,
  );
  const valid = db
    .query(
      `WITH handoffs AS (
           SELECT * FROM (${reviewHandoffs}) WHERE reviewer_session IN (?3,?4)
         )
         SELECT 1 FROM candidates c JOIN review_events cleared ON cleared.review_id='candidate:'||c.id
           AND cleared.event_type='clearance' AND cleared.actor_session=?4 AND cleared.detail=?5
         WHERE c.task_id=?1 AND c.id=?2
         AND NOT EXISTS (
           SELECT 1 FROM handoffs h LEFT JOIN review_events e ON e.review_id=h.review_id
             AND e.event_type='handoff' AND e.actor_session=h.reviewer_session
           WHERE h.candidate_id=c.id OR h.candidate_tree=c.staged_tree OR
             (h.task_id=c.task_id AND (h.reviewer_session=?4 OR e.id IS NULL OR e.id>cleared.id))
         )`,
    )
    .get(id, candidate, person, proof.reviewer, detail);
  return valid ? proof.reviewer : null;
}
