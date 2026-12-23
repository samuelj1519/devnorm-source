// Only for a trusted, quiescent, single-file backup. Never open a live ledger.
import { Database } from "bun:sqlite";
import { lstatSync, readFileSync } from "node:fs";

function timestamp(value: string | null) {
  return (
    typeof value === "string" &&
    value.length === 24 &&
    new Date(value).toJSON() === value
  );
}
function validRevision(n: number | null) {
  return n !== null && Number.isSafeInteger(n) && n > 0;
}

type Prior = {
  revision: number | null;
  plan: string | null;
  at: string | null;
  verdict: string;
};

function summarizePrior(rows: Prior[]) {
  const bound = rows.filter(
    (r) => validRevision(r.revision) && /^[a-f0-9]{64}$/i.test(r.plan ?? ""),
  );
  const first = bound[0];
  const known =
    first &&
    first.at !== bound[1]?.at &&
    rows.every((r) => timestamp(r.at)) &&
    ["PASS", "FAIL"].includes(first.verdict);
  return {
    firstBound: known ? first.verdict : "unknown",
    revision: known ? first.revision : null,
    bound: bound.length,
    unbound: rows.length - bound.length,
  };
}

type Event = {
  revision: number | null;
  baseSha: string | null;
  review: string;
  kind: "open" | "sign" | "handoff" | null;
  at: string | null;
  verdict: string | null;
};

function summarizeReviews(events: Event[]) {
  if (!events.length) return "unknown";
  const groups = Map.groupBy(events, (e) =>
    JSON.stringify([e.revision, e.baseSha]),
  );
  return Array.from(groups.values(), (rows) => {
    const first = rows[0]!;
    const revision = validRevision(first.revision) ? first.revision : null;
    const baseSha = /^[a-f0-9]{40}([a-f0-9]{24})?$/i.test(first.baseSha ?? "")
      ? first.baseSha
      : null;
    const unknown = { revision, baseSha, firstSign: "unknown" };
    if (!revision || !baseSha) return unknown;
    const opened = new Set<string>(),
      signed = new Map<string, string>(),
      handedOff = new Set<string>();
    let resigns = 0,
      handoffs = 0;
    for (const { review, kind, at, verdict } of rows) {
      if (!review || !timestamp(at)) return unknown;
      if (kind === "open") {
        if (opened.has(review)) return unknown;
        opened.add(review);
      } else if (!opened.has(review)) return unknown;
      else if (kind === "handoff") {
        handedOff.add(review);
        handoffs++;
      } else if (kind === "sign") {
        if (
          handedOff.has(review) ||
          !verdict ||
          !["PASS", "FAIL", "PENDING"].includes(verdict)
        )
          return unknown;
        if (signed.has(review)) resigns++;
        else signed.set(review, verdict);
      }
    }
    return {
      revision,
      baseSha,
      firstSign: signed.get(first.review) ?? "unsigned",
      firstHandedOff: handedOff.has(first.review),
      reopens: opened.size - 1,
      resigns,
      handoffs,
      unsigned: opened.size - signed.size,
    };
  });
}

export function reviewSnapshot(file: string, cutoff: string, tasks: string[]) {
  if (
    !file ||
    !timestamp(cutoff) ||
    !tasks.length ||
    tasks.some((t) => !t.trim() || t.trim() !== t) ||
    new Set(tasks).size !== tasks.length
  )
    throw Error("expected snapshot, UTC cutoff and distinct task IDs");
  if (
    !lstatSync(file).isFile() ||
    ["-wal", "-shm", "-journal"].some((s) =>
      lstatSync(file + s, { throwIfNoEntry: false }),
    )
  )
    throw Error("expected offline single file");
  const bytes = readFileSync(file);
  if (bytes[18] !== 1 || bytes[19] !== 1)
    throw Error("expected non-WAL SQLite snapshot");
  const db = Database.deserialize(bytes, true);
  try {
    if (db.query("PRAGMA user_version").values()[0]?.[0] !== 8)
      throw Error("expected v8");
    const tables = db
      .query(
        `
      SELECT name FROM sqlite_schema WHERE type='table'
      AND name IN ('prior_reviews','reviews','review_meta','review_events')`,
      )
      .all();
    if (tables.length !== 4) throw Error("missing review tables");
    // Check revision or event order before applying the cutoff. A clock
    // rollback can otherwise hide an earlier failure and promote a later pass.
    const prior = db.query<Prior, [string, string]>(`
      WITH timeline AS (
        SELECT route_revision AS revision, plan_sha256 AS plan, created_at AS at, verdict,
               max(created_at) OVER (ORDER BY route_revision, created_at) AS latest
        FROM prior_reviews WHERE task_id=?
      )
      SELECT revision, plan, CASE WHEN at<latest THEN NULL ELSE at END AS at, verdict
      FROM timeline WHERE at IS NULL OR at<=? OR strftime('%Y-%m-%dT%H:%M:%fZ',at) IS NOT at ORDER BY at`);
    const events = db.query<Event, [string, string]>(`
      WITH timeline AS (
        SELECT m.route_revision AS revision, r.base_sha AS baseSha, m.review_id AS review,
               e.id, e.event_type AS kind, e.created_at AS at, e.verdict,
               lag(e.created_at) OVER (PARTITION BY m.route_revision,r.base_sha ORDER BY e.id) AS previous
        FROM review_meta m LEFT JOIN reviews r ON r.id=m.review_id
        LEFT JOIN review_events e ON e.review_id=m.review_id AND e.event_type IN ('open','sign','handoff')
        WHERE m.task_id=?
      )
      SELECT revision, baseSha, review, kind, CASE WHEN at<previous THEN NULL ELSE at END AS at, verdict
      FROM timeline WHERE at IS NULL OR at<=? OR strftime('%Y-%m-%dT%H:%M:%fZ',at) IS NOT at ORDER BY id`);
    return {
      cutoff,
      tasks: tasks.map((task) => ({
        task,
        prior: summarizePrior(prior.all(task, cutoff)),
        reviews: summarizeReviews(events.all(task, cutoff)),
      })),
    };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const [file = "", cutoff = "", ...tasks] = Bun.argv.slice(2);
  console.log(JSON.stringify(reviewSnapshot(file, cutoff, tasks), null, 2));
}
