import { confirmRemoval } from "../src/dn/review.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureJson } from "./fixture-process.ts";
import { fixture, roots } from "./task-resume-fixture.ts";

test("handoff recovers the original pending operation from a pre-task ledger without migration", () => {
  const root = mkdtempSync(join(tmpdir(), "dn-before-tasks-"));
  roots.push(root);
  const db = new Database(join(root, "state.sqlite"));
  try {
    db.exec(`
      CREATE TABLE candidates(id TEXT PRIMARY KEY,head_sha TEXT,head_tree TEXT,staged_tree TEXT,author_session TEXT,created_at TEXT);
      CREATE TABLE reviews(id TEXT PRIMARY KEY, candidate_id TEXT);
      CREATE TABLE budgets(task_id TEXT PRIMARY KEY,cap INTEGER,spent INTEGER,authorized INTEGER,updated_at TEXT);
      CREATE TABLE budget_causes(task_id TEXT,cause TEXT,op_id TEXT,status TEXT,PRIMARY KEY(task_id,cause));
      INSERT INTO budgets VALUES ('T1',2,1,1,'old');
      INSERT INTO budget_causes VALUES ('T1','push','op1','reserved');
    `);
    const before = db.query("PRAGMA data_version").get();
    const result = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        join(import.meta.dir, "../src/dn/cli.ts"),
        "handoff",
        "--task",
        "T1",
        "--format",
        "json",
        "--state-dir",
        root,
      ],
      { cwd: root },
    );
    fixtureJson("dn handoff", result);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({
      stateStore: {
        openOps: [{ opId: "op1", cause: "push" }],
        budgets: [{ remaining: 1 }],
      },
      resume: {
        action: "query_operation",
        missing: expect.arrayContaining(["ledger-migration-required"]),
      },
    });
    expect(db.query("PRAGMA data_version").get()).toEqual(before);
  } finally {
    db.close();
  }
});

test("subdirectory reports and handoff verify the root plan on both the candidate and merged tree", () => {
  const f = fixture();
  f.put("plan.md", "before");
  const base = f.save("original plan");
  f.git("branch", "-f", "main", base);
  expect(f.route().ok).toBe(true);
  f.prior();
  f.put("feature", "one");
  const head = f.save("candidate");
  const { candidateId } = f.cli("candidate pin --task T1 --author A");
  const review = (against: string) => {
    const { reviewId } = f.cli(
      "review open --reviewer C --candidate",
      candidateId,
      "--base",
      against,
    );
    expect(
      f.cli("review sign --reviewer C --verdict PASS --review", reviewId).ok,
    ).toBe(true);
  };
  review(base);
  const dir = join(f.cwd, "app");
  mkdirSync(dir);
  const report = join(f.root, "report.json");
  writeFileSync(
    report,
    JSON.stringify({
      headSha: head,
      verified: [{ check: "feature", exit: 0 }],
      unrun: [],
      gaps: [],
    }),
  );
  const check = (cwd: string) =>
    f.cli("report check --task T1 --require-pass --file", report, "--cwd", cwd);
  expect(check(f.cwd).exit).toBe(0);
  expect(check(dir).exit).toBe(0);
  const gate = () => f.cli("gate integrate --task T1 --base main --cwd", dir);
  expect(gate().ok).toBe(true);
  f.git("switch", "main");
  f.put("plan.md", "unexpected change");
  const changed = f.save("other plan");
  f.git("switch", "feat");
  review(changed);
  const merged = check(dir);
  expect(merged.deliveryVerdict).toBe("pending");
  expect(gate().fail).toContainEqual(
    expect.stringContaining("plan-mismatch:T1"),
  );
  expect(merged.resume.action).toBe("verify_plan");
  expect(f.handoff("--cwd", dir)).toMatchObject({
    resume: {
      action: "verify_plan",
      evidence: {
        subject: { combinedTree: merged.evidence.subject.combinedTree },
      },
    },
    layers: { candidate: "pending" },
  });
}, 20000);

test("a re-signed predecessor invalidates direct and inherited proof until a new review resolves it", () => {
  const f = fixture();
  f.route();
  f.prior();
  const old = f.save("old");
  const { reviewId: issue } = f.sign("PENDING");
  const evidence = JSON.stringify({ [issue]: ["verified receipt"] });
  function approve() {
    const { candidateId } = f.cli("candidate pin --author A --task T1");
    const { reviewId } = f.cli(
      "review open --reviewer S --base main --candidate",
      candidateId,
    );
    expect(
      f.cli(
        "review sign --reviewer S --verdict PASS --review",
        reviewId,
        "--resolutions",
        evidence,
      ).ok,
    ).toBe(true);
    return reviewId;
  }
  f.put("work", "fix");
  const fixed = f.save("corrected");
  const pass = approve();
  expect(f.handoff().resume.action).toBe("verify_combination");
  f.put("work", "inherited");
  const inherited = f.save("inherits");
  f.sign("PASS");
  expect(f.handoff().resume.action).toBe("verify_combination");

  const problem = "recipient received a different item ".repeat(20).trim();
  f.git("switch", "--detach", old);
  expect(
    f.cli(
      "review sign --reviewer R --verdict FAIL --review",
      issue,
      "--gaps",
      problem,
    ).ok,
  ).toBe(true);
  f.git("switch", "feat");
  function blocked() {
    const full = f.handoff(),
      brief = f.handoff("--brief");
    expect(full.resume.action).toBe("repair");
    expect(brief.resume).toEqual(full.resume);
    expect(
      brief.stateStore.reviews.find((r: { id: string }) => r.id === issue),
    ).toMatchObject({ gaps: [problem], verdict: "FAIL" });
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
  }
  blocked();
  f.git("switch", "-C", "feat", fixed);
  expect(
    f.cli("review sign --reviewer S --verdict PASS --review", pass).ok,
  ).toBe(true);
  blocked();
  f.git("switch", "-C", "feat", inherited);
  f.put("work", "later inheritance");
  f.save("inherits after the new finding");
  f.sign("PASS");
  blocked();
  const stale = f.sign("PASS");
  const staleReceipt = f.cli(
    "review sign --reviewer R --verdict PASS --review",
    stale.reviewId,
  );
  expect(staleReceipt.ok).toBe(true);
  expect(staleReceipt.resolved).not.toContain(issue);
  const fresh = approve();
  expect(
    f
      .handoff("--brief")
      .stateStore.reviews.find((r: { id: string }) => r.id === issue).foldedGaps
      .resolvedBy,
  ).toBe(fresh);
  expect(f.handoff().resume.action).toBe("verify_combination");
  expect(f.cli("gate integrate --base", f.base).ok).toBe(true);
  function successor(label: string) {
    f.put("work", label);
    f.save(label);
    const { candidateId } = f.cli("candidate pin --author A --task T1");
    const { reviewId } = f.cli(
      "review open --reviewer T --base main --candidate",
      candidateId,
    );
    const receipt = f.cli(
      "review sign --reviewer T --verdict PASS --review",
      reviewId,
    );
    expect(receipt.ok).toBe(true);
    return receipt.resolved;
  }
  for (const label of ["after correction", "next change", "another change"]) {
    expect(successor(label)).toContain(issue);
    const next = f.handoff("--brief");
    expect(next.resume.action).toBe("verify_combination");
    expect(
      next.stateStore.reviews.find((r: { id: string }) => r.id === issue).gaps,
    ).toEqual([problem]);
    expect(f.report().deliveryVerdict).toBe("pass");
    expect(f.cli("gate integrate --base", f.base).ok).toBe(true);
  }
  expect(f.cli("candidate pin --author S --task T1").ok).toBe(true);
  blocked();
  expect(successor("after original reviewer lost eligibility")).not.toContain(
    issue,
  );
  blocked();
  const { candidateId } = f.cli("candidate pin --author A --task T1");
  const { reviewId } = f.cli(
    "review open --reviewer U --base main --candidate",
    candidateId,
  );
  expect(
    f.cli(
      "review sign --reviewer U --verdict PASS --review",
      reviewId,
      "--resolutions",
      evidence,
    ).resolved,
  ).toContain(issue);
  expect(successor("new independent source")).toContain(issue);
  expect(f.handoff().resume.action).toBe("verify_combination");
}, 30000);

test("brief from a subdirectory checks the entire index including ignored gitlinks", () => {
  const f = fixture();
  f.route();
  f.prior();
  const dir = join(f.cwd, "child");
  mkdirSync(dir);
  f.save("original");
  f.sign();
  f.git("config", "diff.relative", "true");
  const action = () => f.handoff("--brief", "--cwd", dir).resume.action;
  f.put("elsewhere", "unrelated");
  expect(action()).toBe("verify_combination");
  f.git("add", "elsewhere");
  expect(f.handoff().resume.action).toBe("pin_candidate");
  expect(action()).toBe("pin_candidate");
  f.git("restore", "--staged", "elsewhere");
  f.git("config", "diff.ignoreSubmodules", "all");
  f.git(
    "update-index",
    "--add",
    "--cacheinfo",
    "160000," + f.base + ",dependency",
  );
  expect(action()).toBe("pin_candidate");
  f.git("update-index", "--force-remove", "dependency");
  expect(action()).toBe("verify_combination");
}, 20000);

test("a handoff under another review ID invalidates the original source and descendants", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("finding");
  const issue = f.sign("FAIL").reviewId;
  function open(name: string) {
    const { candidateId } = f.cli("candidate pin --author A --task T1");
    const { reviewId } = f.cli(
      "review open --base main --candidate",
      candidateId,
      "--reviewer",
      name,
    );
    return reviewId;
  }
  function approve(name: string, explicit = false) {
    const args = explicit
      ? ["--resolutions", JSON.stringify({ [issue]: ["independent evidence"] })]
      : [];
    return f.cli(
      "review sign --verdict PASS --review",
      open(name),
      "--reviewer",
      name,
      ...args,
    ).resolved;
  }
  f.put("work", "fix");
  f.save("correction");
  expect(approve("W", true)).toContain(issue);
  const other = open("W");
  f.put("work", "inherit");
  f.save("first descendant");
  expect(approve("X")).toContain(issue);
  expect(f.handoff().resume.action).toBe("verify_combination");
  expect(f.cli("review handoff --review", other).ok).toBe(true);
  function checkFailure() {
    expect(f.handoff().resume.action).toBe("repair");
    expect(f.handoff("--brief").resume.rework).toContain(issue);
    expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("fail");
  }
  checkFailure();
  f.put("work", "next");
  f.save("second descendant");
  expect(approve("Y")).not.toContain(issue);
  checkFailure();
  expect(approve("Z", true)).toContain(issue);
  expect(f.cli("gate integrate --base", f.base).ok).toBe(true);
  f.put("work", "resume");
  f.save("independent source");
  expect(approve("Y")).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
}, 20000);

test("a later handoff on the cleared candidate supersedes clearance of old work", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("finding");
  const issue = f.sign("FAIL").reviewId;
  const open = (candidateId: string) =>
    f.cli("review open --reviewer W --base main --candidate", candidateId);
  const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
  const prove = (review: string) =>
    f.cli(
      "review sign --reviewer W --verdict PASS --review",
      review,
      "--resolutions",
      JSON.stringify({ [issue]: ["independent check"] }),
    );
  f.put("work", "contribution");
  f.save("original work");
  const old = open(pin()).reviewId;
  expect(f.cli("review handoff --review", old).ok).toBe(true);
  f.put("work", "replacement");
  f.save("replacement");
  const c = pin();
  expect(
    f.cli(
      "review clearance --task T1 --candidate",
      c,
      "--contributor",
      "W",
      "--reviewer",
      "U",
      "--evidence",
      "work removed",
    ).ok,
  ).toBe(true);
  expect(prove(open(c).reviewId).resolved).toContain(issue);
  expect(f.handoff().resume.action).toBe("verify_combination");
  const parallel = open(c).reviewId;
  const waiting = open(c).reviewId;
  expect(f.cli("review handoff --review", parallel).ok).toBe(true);
  expect(f.handoff("--brief").resume.action).toBe("repair");
  expect(open(c).ok).toBe(false);
  expect(prove(waiting).ok).toBe(false);
  expect(f.report().deliveryVerdict).toBe("fail");
  f.put("other", "unrelated");
  f.save("later");
  f.sign("PASS");
  expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
}, 20000);

test("inheritance checks contributors to other tasks in the same delivery", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("finding");
  const issue = f.sign("FAIL").reviewId;
  function approve(task: string, name: string, explicit = false) {
    const { candidateId } = f.cli("candidate pin --author A --task", task);
    const { reviewId } = f.cli(
      "review open --base main --candidate",
      candidateId,
      "--reviewer",
      name,
    );
    const proof = explicit
      ? ["--resolutions", JSON.stringify({ [issue]: ["fresh receipt"] })]
      : [];
    return f.cli(
      "review sign --verdict PASS --review",
      reviewId,
      "--reviewer",
      name,
      ...proof,
    ).resolved;
  }
  f.put("work", "fix");
  f.save("fix");
  expect(approve("T1", "W", true)).toContain(issue);
  f.route("T2");
  expect(
    f.cli(
      "review prior --author W --reviewer P --plan-file plan.md --task T2 --verdict PASS",
    ).ok,
  ).toBe(true);
  approve("T2", "N");
  f.put("other", "next");
  f.save("both");
  approve("T2", "N");
  expect(approve("T1", "S")).not.toContain(issue);
  expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
  expect(approve("T1", "Z", true)).toContain(issue);
  expect(f.cli("gate integrate --base", f.base).ok).toBe(true);
}, 20000);

test("a fast-forward brings other tasks into inheritance even before reattaching them", () => {
  for (const alternate of [false, true]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("problem");
    const issue = f.sign("FAIL").reviewId;
    const resolve = (name: string, explicit = false) => {
      const pin = f.cli("candidate pin --author first --task T1");
      expect(pin.ok).toBe(true);
      const { candidateId } = pin;
      const { reviewId } = f.cli(
        "review open --base main --candidate",
        candidateId,
        "--reviewer",
        name,
      );
      const args = explicit
        ? ["--resolutions", JSON.stringify({ [issue]: ["checked"] })]
        : [];
      const signed = f.cli(
        "review sign --verdict PASS --reviewer",
        name,
        "--review",
        reviewId,
        ...args,
      );
      expect(signed.ok).toBe(true);
      return signed.resolved;
    };
    f.put("work", "fixed");
    f.save("correction");
    expect(resolve("W", true)).toContain(issue);
    if (alternate) {
      f.put("work", "verified again");
      f.save("independent correction");
      expect(resolve("Z", true)).toContain(issue);
    }
    f.git("switch", "-qc", "side");
    f.route("T2");
    expect(
      f.cli(
        "review prior --author W --reviewer P --plan-file plan.md --task T2 --verdict PASS",
      ).ok,
    ).toBe(true);
    f.put("other", "second task");
    f.save("second task");
    f.sign("PASS", "T2");
    f.git("switch", "feat");
    expect(f.report().deliveryVerdict).toBe("pass");
    f.git("merge", "--ff-only", "side");
    const inherited = resolve("Y");
    const verdict = alternate ? "pass" : "fail";
    expect(inherited.includes(issue)).toBe(alternate);
    expect(f.report().deliveryVerdict).toBe(verdict);
    expect(f.cli("gate integrate --base", f.base).ok).toBe(alternate);
    expect(f.handoff().layers.candidate).toBe(verdict);
    expect(f.handoff("--brief").layers.candidate).toBe(verdict);
    if (!alternate) {
      expect(resolve("Z", true)).toContain(issue);
      expect(f.report().deliveryVerdict).toBe("pass");
    }
  }
}, 30000);

test("clearance cannot excuse a delayed ancestor handoff from this or another task", () => {
  for (const relatedTask of ["T2", "T1"]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("old");
    const issue = f.sign("FAIL").reviewId;
    f.route("T2");
    f.prior("T2");
    const pin = (task: string) =>
      f.cli("candidate pin --author A --task", task).candidateId;
    const open = (id: string) =>
      f.cli("review open --reviewer W --base main --candidate", id);
    f.put("alpha", "work to remove");
    const alpha = f.save("first task");
    const first = open(pin("T1"));
    f.put("beta", "retained work");
    const beta = f.save("other task");
    const second = open(pin(relatedTask));
    const transfer = (id: string, file: string) => {
      f.git("switch", "--detach", file === "alpha" ? alpha : beta);
      expect(f.cli("review handoff --review", id, "--paths", file).ok).toBe(
        true,
      );
      f.git("switch", "feat");
    };
    transfer(first.reviewId, "alpha");
    f.put("alpha", "independent replacement");
    f.save("replacement");
    f.sign("PASS", "T2");
    const id = pin("T1");
    expect(
      f.cli(
        "review clearance --task T1 --candidate",
        id,
        "--contributor",
        "W",
        "--reviewer",
        "U",
        "--evidence",
        "alpha replaced",
      ).ok,
    ).toBe(true);
    const pending = open(id);
    const prove = (review: string) =>
      f.cli(
        "review sign --reviewer W --verdict PASS --review",
        review,
        "--resolutions",
        JSON.stringify({ [issue]: ["rechecked"] }),
      );
    expect(prove(open(id).reviewId).resolved).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
    transfer(second.reviewId, "beta");
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(f.handoff("--brief").resume.rework).toContain(issue);
    expect(open(id).ok).toBe(false);
    expect(prove(pending.reviewId).ok).toBe(false);
    f.put("next", "additional work");
    f.save("descendant");
    f.sign("PASS", "T2");
    f.sign("PASS");
    expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
    const fresh = f.cli(
      "review open --reviewer Z --base main --candidate",
      pin("T1"),
    );
    expect(
      f.cli(
        "review sign --reviewer Z --verdict PASS --review",
        fresh.reviewId,
        "--resolutions",
        JSON.stringify({ [issue]: ["checked independently"] }),
      ).resolved,
    ).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
  }
}, 40000);

test("clearance and its order commit together, including before the first review opens", () => {
  const f = fixture();
  f.route();
  f.prior();
  const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
  const open = (id: string) =>
    f.cli("review open --reviewer W --base main --candidate", id);
  f.put("one", "original");
  const first = f.save("one");
  const a = open(pin()).reviewId;
  f.put("two", "retained work");
  const second = f.save("two");
  const b = open(pin()).reviewId;
  f.git("switch", "--detach", first);
  expect(f.cli("review handoff --paths one --review", a).ok).toBe(true);
  f.git("switch", "feat");
  f.put("one", "removed");
  f.save("replacement");
  const clear = (id: string) =>
    f.cli(
      "review clearance --contributor W --reviewer U --task T1 --evidence replaced --candidate",
      id,
    );
  const current = pin();
  const db = new Database(join(f.ledger, "state.sqlite"));
  try {
    db.exec(
      "CREATE TRIGGER stop_clearance BEFORE INSERT ON review_events WHEN NEW.event_type='clearance' BEGIN SELECT RAISE(ABORT,'injected'); END",
    );
    expect(() =>
      confirmRemoval({
        cwd: f.cwd,
        stateDir: f.ledger,
        taskId: "T1",
        candidateId: current,
        contributor: "W",
        reviewer: "U",
        evidence: "replaced",
      }),
    ).toThrow("injected");
    expect(db.query("SELECT * FROM contributor_clearance").all()).toHaveLength(
      0,
    );
    db.exec("DROP TRIGGER stop_clearance");
    expect(clear(current).ok).toBe(true);
    f.git("switch", "--detach", second);
    expect(f.cli("review handoff --paths two --review", b).ok).toBe(true);
    f.git("switch", "feat");
    expect(open(current).error).toBe("reviewer-disqualified-for-candidate");
    f.put("two", "independent replacement");
    f.save("both replaced");
    const both = pin();
    expect(clear(both).ok).toBe(true);
    const valid = open(both);
    expect(valid.ok).toBe(true);
    expect(
      f.cli("review sign --reviewer W --verdict PASS --review", valid.reviewId)
        .ok,
    ).toBe(true);
    expect(f.report().deliveryVerdict).toBe("pass");
    db.exec("DELETE FROM review_events WHERE event_type='clearance'");
    expect(open(both).error).toBe("reviewer-disqualified-for-candidate");
    expect(f.report().deliveryVerdict).not.toBe("pass");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("pass");
  } finally {
    db.close();
  }
}, 20000);
