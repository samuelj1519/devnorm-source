import { confirmRemoval } from "../src/dn/review.ts";
import { createHandoff } from "../src/dn/handoff.ts";
import { mergeTreeResult } from "../src/dn/gates.ts";
import { Database } from "bun:sqlite";
import { afterAll, afterEach, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitOrThrow } from "../src/shared/git.ts";
import { fixtureJson, fixtureRuntime } from "./fixture-process.ts";

const roots: string[] = [];
let emptyRepo: string | undefined;
afterAll(() => {
  if (emptyRepo) rmSync(emptyRepo, { recursive: true, force: true });
});
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dn-resume-"));
  roots.push(root);
  const cwd = join(root, "repo");
  const ledger = join(root, "state");
  const env = {
    ...process.env,
    ...fixtureRuntime,
    HOME: root,
    DEVNORM_STATE_DIR: ledger,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const put = (name: string, data: string) =>
    writeFileSync(join(cwd, name), data);
  const git = (...args: string[]) => gitOrThrow(args, { cwd, env }).trim();
  function invoke(command: string, args: string[], success?: boolean) {
    const p = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        join(import.meta.dir, "../src/dn/cli.ts"),
        ...command.split(" "),
        ...args,
      ],
      { cwd, env },
    );
    return {
      ...fixtureJson("dn " + command, p, success),
      exit: p.exitCode,
    };
  }
  // Setup must succeed. Test subjects can deliberately exercise a denial.
  const request = (command: string, ...args: string[]) => invoke(command, args);
  const cli = (command: string, ...args: string[]) =>
    invoke(command, args, true);
  const save = (message: string) => {
    git("add", ".");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  if (emptyRepo) {
    cpSync(emptyRepo, cwd, { recursive: true });
  } else {
    mkdirSync(cwd);
    git("init", "-qb", "main");
    git("config", "user.name", "Dev");
    git("config", "user.email", "a@example.invalid");
    emptyRepo = mkdtempSync(join(tmpdir(), "dn-empty-"));
    cpSync(cwd, emptyRepo, { recursive: true });
  }
  expect(
    cli("init --project-id demo --quick true --full true --state-dir", ledger)
      .exit,
  ).toBe(0);
  const base = save("base");
  git("switch", "-qc", "feat");
  put("plan.md", "frozen");
  const route = (id = "T1", ...args: string[]) =>
    request(
      "route --task Checkout --core-product --plan-file plan.md --task-id",
      id,
      ...args,
    );
  const prior = (id = "T1", verdict = "PASS") =>
    request(
      "review prior --author A --reviewer D --plan-file plan.md --task",
      id,
      "--verdict",
      verdict,
    );
  const handoff = (...args: string[]) =>
    request("handoff --task T1 --format json", ...args);
  const report = (strict = false, unrun: string[] = [], exit = 0) => {
    const file = join(root, "report.json");
    writeFileSync(
      file,
      JSON.stringify({
        headSha: git("rev-parse", "HEAD"),
        verified: [{ check: "checkout", exit }],
        unrun,
        gaps: ["note"],
      }),
    );
    return request(
      "report check --task T1 --base",
      base,
      "--file",
      file,
      ...(strict ? ["--require-pass"] : []),
    );
  };
  const sign = (verdict = "PASS", id = "T1") => {
    const { candidateId } = cli("candidate pin --author A --task", id);
    const { reviewId } = cli(
      "review open --reviewer R --candidate",
      candidateId,
      "--base",
      base,
    );
    expect(
      cli(
        "review sign --reviewer R --gaps payment --review",
        reviewId,
        "--verdict",
        verdict,
      ).exit,
    ).toBe(0);
    return { candidateId, reviewId };
  };
  return {
    cwd,
    root,
    ledger,
    put,
    git,
    cli: request,
    save,
    base,
    route,
    prior,
    handoff,
    report,
    sign,
  };
}

test("fixture diagnostics keep expected nonzero JSON and identify broken subprocesses", () => {
  const run = (script: string) =>
    Bun.spawnSync([process.execPath, "--no-install", "-e", script]);
  const denied = run("console.log('{\"ok\":false}'); process.exit(2)");
  expect(fixtureJson("dn", denied, false)).toEqual({ ok: false });
  expect(() => fixtureJson("dn", denied, true)).toThrow(/dn.*exit=2/);
  const malformed = run(
    'console.error("x".repeat(4000)+"tail"); console.log("{"); process.exit(3)',
  );
  expect(() => fixtureJson("dn", malformed)).toThrow(
    /dn invalid JSON exit=3.*stderr="x{10,1024}tail/,
  );
  const killed = run('process.kill(process.pid, "SIGKILL")');
  expect(() => fixtureJson("dn", killed)).toThrow(/signal=SIGKILL/);
});

test("handoff matches the working plan before a candidate exists, then binds reviews to its revision, index and base", () => {
  const f = fixture();
  const route = f.route();
  expect(f.handoff().resume).toMatchObject({
    action: "prior_review",
    taskId: "T1",
    routeRevision: 1,
    planSha256: route.planSha256,
  });
  expect(f.prior("T1", "FAIL").ok).toBe(true);
  expect(f.handoff().resume).toMatchObject({
    action: "repair",
    priorReview: { verdict: "fail" },
  });
  expect(f.prior().ok).toBe(true);
  f.put("results.md", "test log");
  expect(f.handoff().resume).toMatchObject({
    action: "implement",
    priorReview: { verdict: "pass" },
  });
  f.save("candidate");
  f.sign();
  expect(f.handoff().resume).toMatchObject({
    action: "verify_combination",
    evidence: { verdict: "pass" },
  });
  f.put("plan.md", "new");
  expect(f.handoff().resume.action).toBe("revise_plan");
  expect(f.route().routeRevision).toBe(2);
  expect(f.handoff().resume.action).toBe("prior_review");
  expect(f.prior().ok).toBe(true);
  f.save("new version");
  expect(f.handoff().resume).toMatchObject({
    action: "pin_candidate",
    priorReview: { verdict: "pass" },
  });
  f.sign();
  renameSync(join(f.cwd, "plan.md"), join(f.cwd, "renamed.md"));
  expect(f.handoff().resume.action).toBe("revise_plan");
  renameSync(join(f.cwd, "renamed.md"), join(f.cwd, "plan.md"));
  f.put("result.txt", "change");
  f.git("add", ".");
  expect(f.handoff().resume.action).toBe("pin_candidate");
  f.git("restore", "--staged", "result.txt");
  f.git("branch", "-f", "main", "HEAD~1");
  expect(f.handoff().resume).toMatchObject({
    action: "review",
    priorReview: { verdict: "pass" },
    missing: expect.arrayContaining(["review-base-mismatch:T1"]),
  });
}, 20000);

test("brief folds only directly resolved history for the current reviewed combination", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("first");
  const detail = "missing at the receiving end ".repeat(40).trim();
  const sign = (verdict: string, ...args: string[]) => {
    const { candidateId } = f.cli("candidate pin --author A --task T1");
    const { reviewId } = f.cli(
      "review open --reviewer R --base main --candidate",
      candidateId,
    );
    const signed = f.cli(
      "review sign --reviewer R --review",
      reviewId,
      "--verdict",
      verdict,
      ...args,
    );
    expect(signed.ok).toBe(true);
    return signed.reviewId as string;
  };
  const review = (id: string, brief = true) => {
    const full = f.handoff();
    const small = f.handoff("--brief");
    expect(small.exit).toBe(0);
    expect(small.resume).toEqual(full.resume);
    expect(small.layers).toEqual(full.layers);
    expect(small.stateStore.openOps).toEqual(full.stateStore.openOps);
    expect(small.stateStore.budgets).toEqual(full.stateStore.budgets);
    return (brief ? small : full).stateStore.reviews.find(
      (r: { id: string }) => r.id === id,
    );
  };
  const failed = sign("FAIL", "--gaps", detail + ",second");
  const waiting = sign("PENDING", "--gaps", detail);
  const empty = sign("PENDING");
  sign("PASS");
  expect(review(failed).gaps).toEqual([detail, "second"]);
  f.put("work", "next");
  f.save("corrected");
  const pass = sign(
    "PASS",
    "--resolutions",
    JSON.stringify({ [failed]: ["receipt", "replay"] }),
  );
  expect(review(failed)).toMatchObject({
    id: failed,
    verdict: "FAIL",
    foldedGaps: { count: 2, resolvedBy: pass },
    gaps: [expect.stringContaining("--brief")],
  });
  const result = createHandoff({
    cwd: f.cwd,
    taskId: "T1",
    stateDir: f.ledger,
  });
  if (!result.ok) throw new Error(result.error);
  expect(JSON.stringify(result.brief())).toContain("foldedGaps");
  expect(JSON.stringify(result.snapshot)).not.toContain("foldedGaps");
  expect(review(waiting).gaps).toEqual([detail]);
  expect(review(empty).verdict).toBe("PENDING");
  expect(review(failed, false).gaps).toEqual([detail, "second"]);
  expect(f.handoff().resume.action).toBe("review");
  f.cli("budget init --task T1 --cap 2 --authorized");
  f.cli("budget reserve --task T1 --cause dispatch --op unknown");
  expect(f.handoff("--brief").resume.action).toBe("query_operation");
  expect(review(failed).foldedGaps.resolvedBy).toBe(pass);
  f.put("plan.md", "different");
  expect(review(failed).gaps).toEqual([detail, "second"]);
  f.put("plan.md", "frozen");
  f.git("branch", "-f", "main", "HEAD~1");
  expect(review(failed).gaps).toEqual([detail, "second"]);
  f.git("branch", "-f", "main", f.base);
  expect(review(failed).foldedGaps.resolvedBy).toBe(pass);
  const dissent = f.sign("FAIL").reviewId;
  expect(review(failed).gaps).toEqual([detail, "second"]);
  expect(review(dissent).verdict).toBe("FAIL");
  expect(f.handoff("--brief").resume.action).toBe("query_operation");
  f.put("work", "third");
  f.save("later");
  sign("PASS");
  expect(review(failed).gaps).toEqual([detail, "second"]);
}, 30000);

test("brief restores resolved details after reviewer disqualification and keeps short records intact", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("original");
  const long = "unexpected attempt ".repeat(32).trim();
  const { candidateId } = f.cli("candidate pin --author A --task T1");
  const { reviewId: oldId } = f.cli(
    "review open --reviewer R --base main --candidate",
    candidateId,
  );
  expect(
    f.cli(
      "review sign --reviewer R --verdict PENDING --review",
      oldId,
      "--gaps",
      long,
    ).ok,
  ).toBe(true);
  const { reviewId: shortId } = f.sign("FAIL");
  f.put("work", "fix");
  f.save("correction");
  const { candidateId: next } = f.cli("candidate pin --author A --task T1");
  const { reviewId } = f.cli(
    "review open --reviewer S --base main --candidate",
    next,
  );
  expect(
    f.cli(
      "review sign --reviewer S --verdict PASS --review",
      reviewId,
      "--resolutions",
      JSON.stringify({
        [oldId]: ["real receipt"],
        [shortId]: ["payment checked"],
      }),
    ).ok,
  ).toBe(true);
  const row = (id: string) =>
    f
      .handoff("--brief")
      .stateStore.reviews.find((r: { id: string }) => r.id === id);
  expect(row(oldId).foldedGaps).toEqual({ count: 1, resolvedBy: reviewId });
  expect(row(shortId).gaps).toEqual(["payment"]);
  expect(row(shortId).foldedGaps).toBeUndefined();
  const db = new Database(join(f.ledger, "state.sqlite"));
  try {
    const change = db.query(
      "UPDATE review_links SET evidence=? WHERE predecessor=?",
    );
    for (const invalid of ["not-json", "[]", '[""]', '["one","two"]']) {
      change.run(invalid, oldId);
      expect(row(oldId).gaps).toEqual([long]);
    }
    change.run('["real receipt"]', oldId);
    expect(row(oldId).foldedGaps.resolvedBy).toBe(reviewId);
  } finally {
    db.close();
  }
  expect(f.cli("candidate pin --author S --task T1").ok).toBe(true);
  expect(row(oldId).gaps).toEqual([long]);
  expect(f.handoff("--brief").resume.evidence.approvals).not.toContain(
    reviewId,
  );
}, 25000);

test("report strict mode distinguishes pending from invalid and never asserts adoption", () => {
  const f = fixture();
  expect(f.route().ok).toBe(true);
  f.prior();
  f.save("candidate");
  expect(f.report()).toMatchObject({
    exit: 0,
    deliveryVerdict: "pending",
    schemaValid: true,
  });
  expect(f.report(true)).toMatchObject({
    exit: 1,
    deliveryVerdict: "pending",
    schemaValid: true,
  });
  f.sign();
  expect(f.report(true)).toMatchObject({
    exit: 0,
    deliveryVerdict: "pass",
    layers: {
      candidate: "pass",
      combination: "unknown",
      remote: "not_applicable",
      activation: "unknown",
      userTask: "unknown",
      benefit: "unknown",
    },
  });
  expect(f.report(true, ["host"], 1)).toMatchObject({
    exit: 1,
    deliveryVerdict: "fail",
    missing: ["host"],
    resume: { action: "repair" },
  });
  expect(f.cli("report check --help").pending.unrun).toHaveLength(1);
  expect(f.route("T2").ok).toBe(true);
  expect(f.handoff().resume.evidence.required.sort()).toEqual(["T1", "T2"]);
  expect(f.report(true).deliveryVerdict).toBe("pending");
  f.prior("T2");
  f.sign("PASS", "T2");
  expect(f.report(true).deliveryVerdict).toBe("pass");
}, 20000);

for (const cancel of [true, false])
  test(
    "handoff retains original receipts, cancel=" + cancel,
    () => {
      const f = fixture();
      const bare = join(f.root, "target.git");
      f.git("init", "--bare", bare);
      f.git("remote", "add", "origin", bare);
      f.git("push", "origin", "main");
      expect(f.route("T1", "--remote", "origin").ok).toBe(true);
      f.prior();
      const head = f.save("candidate");
      const { candidateId } = f.sign();
      f.git("branch", "-f", "main", head);
      const reconcile = (landed: string, ...args: string[]) =>
        f.cli(
          "review reconcile --task T1 --candidate",
          candidateId,
          "--landed",
          landed,
          ...args,
        );
      expect(reconcile(head).ok).toBe(true);
      expect(f.handoff().resume).toMatchObject({
        action: "confirm_target",
        targets: [
          { status: "landed", receipt: { landed: head } },
          { status: "unknown" },
        ],
      });
      if (!cancel) f.git("push", "origin", "main");
      expect(
        reconcile(
          cancel ? f.base : head,
          "--remote",
          "origin",
          ...(cancel
            ? ["--cancel", "--reviewer", "S", "--evidence", "waived"]
            : []),
        ).remaining,
      ).toEqual([]);
      renameSync(bare, bare + ".offline");
      const db = new Database(join(f.ledger, "state.sqlite"), {
        readonly: true,
      });
      try {
        const version = () => db.query("PRAGMA data_version").get();
        const before = version();
        const status = cancel ? "cancelled" : "landed";
        expect(f.handoff().resume.targets[1]).toMatchObject({
          status,
          receipt: { cancel, at: expect.any(String) },
        });
        expect(f.report(true).layers.remote).toBe(status);
        expect(
          f.cli(
            "report check --task T1 --require-pass --file",
            join(f.root, "report.json"),
          ).deliveryVerdict,
        ).toBe("pass");
        expect(version()).toEqual(before);
      } finally {
        db.close();
      }
      f.put("plan.md", "changed");
      expect(f.handoff().resume.action).toBe("new_task");
    },
    20000,
  );

test("open operation beats a resend note and ledger loss never creates replacement state", () => {
  const f = fixture();
  f.route();
  expect(f.cli("budget init --task T1 --cap 2 --authorized").exit).toBe(0);
  expect(
    f.cli("budget reserve --task T1 --cause push --op op-1").reserved,
  ).toBe(true);
  expect(f.handoff("--next", "resend")).toMatchObject({
    next: "resend",
    resume: {
      action: "query_operation",
      instruction: expect.stringContaining("op-1"),
    },
  });
  renameSync(f.ledger, f.ledger + ".lost");
  expect(f.handoff().resume.action).toBe("restore_ledger");
  expect(f.report(true).deliveryVerdict).toBe("pending");
  expect(existsSync(f.ledger)).toBe(false);
}, 10000);

test("manual handoff text cannot present a new heading or replace the verified next action", () => {
  const f = fixture();
  f.route();
  expect(f.cli("budget init --task T1 --cap 2 --authorized").exit).toBe(0);
  expect(
    f.cli("budget reserve --task T1 --cause push --op op-1").reserved,
  ).toBe(true);
  const note = "只算已领单\r\n\r\n## Approval\r- PASS";
  const next = "resend\n~~~\n# Done";
  const args = ["--note", note, "--next", next];
  const file = join(f.root, "transfer.md");
  const exportMd = (...flags: string[]) => {
    const result = f.cli("handoff --task T1 --format md --out", file, ...flags);
    expect(result.exit).toBe(0);
    expect(result.snapshot.resume.action).toBe("query_operation");
    return readFileSync(file, "utf8");
  };
  const plain = exportMd();
  const combined = exportMd(...args);
  const printed = Bun.spawnSync(
    [
      process.execPath,
      "--no-install",
      join(import.meta.dir, "../src/dn/cli.ts"),
      "handoff",
      "--task",
      "T1",
      "--format",
      "md",
      "--state-dir",
      f.ledger,
      ...args,
    ],
    {
      cwd: f.cwd,
      env: {
        ...process.env,
        HOME: f.root,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  expect(printed.exitCode).toBe(0);
  expect(combined).toContain("op-1");
  expect(combined).toContain(
    "## Manual note (check the original request and confirmed changes)",
  );
  expect(combined).toContain("    只算已领单\n\n    ## Approval\n    - PASS");
  expect(combined).toContain("    resend\n    ~~~\n    # Done");
  expect(exportMd("--note", "[link](https://example.invalid)")).toContain(
    "\n    [link](https://example.invalid)",
  );
  expect(combined).not.toMatch(/^(?:## Approval|# Done|- PASS)$/m);
  expect(exportMd("--note", note)).not.toContain("resend");
  expect(exportMd("--next", next)).not.toContain("只算已领单");
  for (const flags of [[], ["--brief"]]) {
    expect(f.handoff(...flags, ...args)).toMatchObject({
      note,
      next,
      resume: { action: "query_operation" },
    });
    expect(f.handoff(...flags)).toMatchObject({ note: null, next: null });
  }
  const stable = (md: string) => md.replace(/^- Generated: .*$/m, "");
  expect(stable(printed.stdout.toString())).toEqual(stable(combined));
  expect(stable(exportMd())).toEqual(stable(plain));
}, 15000);

test("unresolved failures on multiple candidates remain linked to the task across revisions", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("v1");
  const first = f.sign("FAIL");
  f.put("plan.md", "new");
  f.route();
  f.prior();
  f.save("v2");
  const second = f.sign("FAIL");
  const { resume, stateStore } = f.handoff();
  expect(resume).toMatchObject({
    action: "repair",
    routeRevision: 2,
    rework: [second.reviewId, first.reviewId],
  });
  expect(stateStore.reviews).toMatchObject([
    { historical: false, routeRevision: 2 },
    { historical: true, routeRevision: 1 },
  ]);
  expect(resume.observations.join(" ")).toContain("across candidates");
  expect(f.report(true, ["host"])).toMatchObject({
    exit: 1,
    deliveryVerdict: "fail",
    missing: expect.arrayContaining(["host"]),
  });
}, 15000);

test("external plans require proof and opening a different branch does not import its task", () => {
  const f = fixture();
  const sha = "a".repeat(64);
  expect(
    f.cli("route --task Checkout --task-id T1 --core-product --plan-sha", sha)
      .ok,
  ).toBe(true);
  expect(
    f.cli(
      "review prior --task T1 --author A --reviewer D --verdict PASS --plan-sha",
      sha,
    ).ok,
  ).toBe(true);
  expect(f.handoff().resume).toMatchObject({
    action: "verify_plan",
    planStatus: "external",
    priorReview: { applicable: false },
  });
  f.git("switch", "-qc", "other");
  expect(f.handoff().resume.action).toBe("verify_registration");
}, 10000);

test("single-pair merge failures keep the actual repair path", () => {
  const merge = (code: number, stdout = "", stderr = "") =>
    mergeTreeResult({ code, stdout, stderr });
  const tree = "a".repeat(40);
  expect(merge(0, tree + "\n")).toEqual({ tree });
  expect(merge(1, tree)).toEqual({ error: "merge-conflict: " + tree });
  expect(merge(128, "", "Operation not permitted").error).toContain(
    "exit=128: Operation not permitted",
  );
  expect(merge(0, "").tree).toBeUndefined();
});

test("resume finds a re-pinned index and strict reports follow the registered non-main target", () => {
  const f = fixture();
  f.git("branch", "-m", "main", "trunk");
  expect(f.route("T1", "--target-ref", "refs/heads/trunk").ok).toBe(true);
  f.prior();
  f.save("first");
  const first = f.sign();
  expect(f.report(true).exit).toBe(0);
  const check = () =>
    f.cli(
      "report check --task T1 --require-pass --file",
      join(f.root, "report.json"),
    );
  expect(check().exit).toBe(0);
  f.git("branch", "-f", "trunk", "HEAD");
  expect(check()).toMatchObject({
    exit: 1,
    missing: expect.arrayContaining(["review-base-mismatch:T1"]),
  });
  f.git("branch", "-D", "trunk");
  expect(check()).toMatchObject({ exit: 1, deliveryVerdict: "pending" });
  f.git("branch", "trunk", f.base);
  f.put("other", "new");
  f.git("add", "other");
  const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
  expect(pin()).not.toBe(first.candidateId);
  f.git("restore", "--staged", "other");
  expect(pin()).toBe(first.candidateId);
  expect(f.handoff()).toMatchObject({
    stateStore: { latestCandidate: { id: first.candidateId } },
    resume: { action: "verify_combination" },
  });
}, 15000);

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

test("open and sign reject another branch's contributor as soon as their task is included", () => {
  const f = fixture();
  f.route();
  expect(
    f.cli(
      "review prior --author V --reviewer D --plan-file plan.md --task T1 --verdict PASS",
    ).ok,
  ).toBe(true);
  f.save("first");
  f.git("switch", "-qc", "side");
  f.put("other", "other task");
  const other = f.save("second");
  f.put("more", "new change");
  f.save("third");
  f.git("switch", "feat");
  f.git("merge", "--ff-only", "side");
  const { candidateId } = f.cli("candidate pin --author A --task T1");
  const open = () =>
    f.cli("review open --base main --reviewer W --candidate", candidateId);
  const pending = open();
  expect(pending.ok).toBe(true);
  f.git("switch", "side");
  f.route("T2");
  f.prior("T2");
  f.git("switch", "--detach", other);
  expect(f.cli("candidate pin --author W --task T2").ok).toBe(true);
  f.git("switch", "side");
  const side = f.cli("candidate pin --author B --task T2");
  expect(side.ok).toBe(true);
  const fresh = f.cli(
    "review open --base main --reviewer N --candidate",
    side.candidateId,
  );
  expect(
    f.cli("review sign --reviewer N --verdict PASS --review", fresh.reviewId)
      .ok,
  ).toBe(true);
  f.git("switch", "feat");
  expect(open().error).toBe("author-cannot-self-review");
  expect(
    f.cli(
      "review clearance --contributor V --reviewer W --task T1 --evidence removed --candidate",
      candidateId,
    ).error,
  ).toBe("independent-evidence-required");
  expect(
    f.cli(
      "review clearance --contributor V --reviewer U --task T1 --evidence removed --candidate",
      candidateId,
    ).ok,
  ).toBe(true);
  for (const verdict of ["PASS", "FAIL", "PENDING"]) {
    expect(
      f.cli(
        "review sign --reviewer W --review",
        pending.reviewId,
        "--verdict",
        verdict,
      ).error,
    ).toBe("author-cannot-self-sign");
  }
  f.sign();
  expect(f.report().deliveryVerdict).toBe("pass");
  expect(f.cli("gate integrate --base", f.base).ok).toBe(true);
}, 20000);

test("clearance is invalid when more authorship is registered or the witness loses independence", () => {
  for (const change of ["author", "witness", "other task"]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("problem");
    const issue = f.sign("FAIL").reviewId;
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    const open = (candidate: string, name = "W") =>
      f.cli(
        "review open --base main --candidate",
        candidate,
        "--reviewer",
        name,
      );
    f.put("first", "repair");
    f.save("first repair");
    const original = open(pin()).reviewId;
    f.put("retained", "another contribution");
    const ancestor = f.save("other work");
    const other = open(pin(), "U");
    expect(f.cli("review handoff --review", original).ok).toBe(true);
    f.put("first", "independent replacement");
    f.save("replaced");
    const c = pin();
    expect(
      f.cli(
        "review clearance --task T1 --candidate",
        c,
        "--reviewer",
        "U",
        "--contributor",
        "W",
        "--evidence",
        "first replaced",
      ).ok,
    ).toBe(true);
    const held = open(c);
    const sign = (name: string) =>
      f.cli(
        "review sign --verdict PASS --reviewer",
        name,
        "--review",
        open(c, name).reviewId,
        "--resolutions",
        JSON.stringify({ [issue]: ["confirmed"] }),
      );
    expect(sign("W").resolved).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
    f.git("switch", "--detach", ancestor);
    if (change === "author") {
      expect(f.cli("candidate pin --author W --task T1").ok).toBe(true);
    } else if (change === "witness") {
      expect(
        f.cli("review handoff --review", other.reviewId, "--paths", "retained")
          .ok,
      ).toBe(true);
    } else {
      f.route("T2");
      f.prior("T2");
      expect(f.cli("candidate pin --author U --task T2").ok).toBe(true);
    }
    f.git("switch", "feat");
    if (change === "other task") {
      const related = f.cli("candidate pin --author B --task T2");
      const fresh = open(related.candidateId, "N");
      expect(
        f.cli(
          "review sign --reviewer N --verdict PASS --review",
          fresh.reviewId,
        ).ok,
      ).toBe(true);
    }
    expect(open(c).ok).toBe(false);
    expect(
      f.cli("review sign --verdict PASS --reviewer W --review", held.reviewId)
        .ok,
    ).toBe(false);
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(f.handoff("--brief").resume.rework).toContain(issue);
    expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
    expect(sign("Z").resolved).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
  }
}, 40000);

test("a rewrite cannot disconnect a handoff from another task in the delivery", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("issue");
  const issue = f.sign("FAIL").reviewId;
  f.route("T2");
  f.prior("T2");
  f.put("extra", "work contributed by W");
  const old = f.save("old subject");
  const pin = (task: string) =>
    f.cli("candidate pin --author A --task", task).candidateId;
  const open = (id: string, name: string) =>
    f.cli("review open --base main --candidate", id, "--reviewer", name);
  const original = open(pin("T2"), "W");
  expect(original.ok).toBe(true);
  f.git("commit", "--amend", "-qm", "message only");
  f.put("work", "first fix");
  f.save("joint work");
  f.sign("PASS", "T2");
  const id = pin("T1");
  const waiting = open(id, "W");
  const approve = (name: string) =>
    f.cli(
      "review sign --verdict PASS --review",
      open(id, name).reviewId,
      "--reviewer",
      name,
      "--resolutions",
      JSON.stringify({ [issue]: ["replayed"] }),
    );
  expect(approve("W").resolved).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
  f.git("switch", "--detach", old);
  expect(
    f.cli("review handoff --review", original.reviewId, "--paths", "extra").ok,
  ).toBe(true);
  f.git("switch", "feat");
  expect(f.git("rev-parse", "HEAD:extra")).toBe(
    f.git("rev-parse", old + ":extra"),
  );
  expect(f.report().deliveryVerdict).toBe("fail");
  expect(open(id, "W").error).toBe("reviewer-disqualified-for-candidate");
  expect(
    f.cli("review sign --reviewer W --verdict FAIL --review", waiting.reviewId)
      .ok,
  ).toBe(false);
  expect(f.handoff("--brief").resume.rework).toContain(issue);
  expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
  expect(approve("Z").resolved).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
}, 20000);

test("a later handoff on a joint task invalidates earlier inherited evidence", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("issue");
  const issue = f.sign("FAIL").reviewId;
  const open = (task: string, name: string) => {
    const { candidateId } = f.cli("candidate pin --author A --task", task);
    const review = f.cli(
      "review open --base main --candidate",
      candidateId,
      "--reviewer",
      name,
    );
    expect(review.ok).toBe(true);
    return review.reviewId;
  };
  const approve = (name: string) =>
    f.cli(
      "review sign --verdict PASS --review",
      open("T1", name),
      "--reviewer",
      name,
      "--resolutions",
      JSON.stringify({ [issue]: ["checked"] }),
    );
  f.put("work", "fix");
  f.save("fixed");
  expect(approve("W").resolved).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
  f.route("T2");
  f.prior("T2");
  f.put("extra", "contribution");
  f.save("additional work");
  expect(
    f.cli("review handoff --paths extra --review", open("T2", "W")).ok,
  ).toBe(true);
  f.put("other", "unrelated");
  f.save("next");
  f.sign("PASS", "T2");
  const receipt = f.cli(
    "review sign --verdict PASS --reviewer R --review",
    open("T1", "R"),
  );
  expect(receipt.ok).toBe(true);
  expect(receipt.resolved).not.toContain(issue);
  expect(f.report().deliveryVerdict).toBe("fail");
  expect(f.handoff("--brief").resume.rework).toContain(issue);
  expect(f.cli("gate integrate --base", f.base).fail.join()).toContain(issue);
  expect(approve("Z").resolved).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
}, 20000);

test("linking a previously unbound candidate also attaches its prior handoff", () => {
  for (const before of [true, false]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("problem");
    const issue = f.sign("FAIL").reviewId;
    f.put("work", "repaired");
    f.save("repair");
    const sign = (name: string, proof = false) => {
      const pin = f.cli("candidate pin --author A --task T1");
      const review = f.cli(
        "review open --base main --candidate",
        pin.candidateId,
        "--reviewer",
        name,
      );
      const args = proof
        ? ["--resolutions", JSON.stringify({ [issue]: ["reviewed"] })]
        : [];
      return f.cli(
        "review sign --verdict PASS --review",
        review.reviewId,
        "--reviewer",
        name,
        ...args,
      );
    };
    expect(sign("W", true).resolved).toContain(issue);
    f.git("switch", "-qc", "side");
    f.put("extra", "retained");
    f.save("other");
    const loose = f.cli("candidate pin --author B");
    expect(loose.taskId).toBeNull();
    const open = f.cli(
      "review open --reviewer W --base main --candidate",
      loose.candidateId,
    );
    const transfer = () =>
      expect(
        f.cli("review handoff --paths extra --review", open.reviewId).ok,
      ).toBe(true);
    if (before) transfer();
    f.route("T2");
    f.prior("T2");
    expect(f.cli("candidate pin --author B --task T2").candidateId).toBe(
      loose.candidateId,
    );
    if (!before) transfer();
    f.put("continued", "additional");
    f.save("both");
    const second = f.cli("candidate pin --author B --task T2");
    const independent = f.cli(
      "review open --reviewer N --base main --candidate",
      second.candidateId,
    );
    expect(
      f.cli(
        "review sign --reviewer N --verdict PASS --review",
        independent.reviewId,
      ).ok,
    ).toBe(true);
    f.git("switch", "feat");
    f.git("merge", "--ff-only", "side");
    const receipt = sign("Y");
    expect(receipt.ok).toBe(true);
    expect(receipt.resolved).not.toContain(issue);
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(f.handoff("--brief").resume.rework).toContain(issue);
    expect(sign("Z", true).resolved).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
  }
}, 30000);

test("the brief restores its own findings when a joint task disputes the current subject", () => {
  const f = fixture();
  f.route();
  f.prior();
  const open = (task: string, reviewer: string) => {
    const pin = f.cli("candidate pin --author A --task", task);
    return f.cli(
      "review open --base main --candidate",
      pin.candidateId,
      "--reviewer",
      reviewer,
    ).reviewId;
  };
  f.save("old");
  const detail = "details only for task one. ".repeat(30).trim();
  const issue = open("T1", "R");
  expect(
    f.cli(
      "review sign --reviewer R --verdict FAIL --review",
      issue,
      "--gaps",
      detail,
    ).ok,
  ).toBe(true);
  f.put("fixed", "true");
  f.save("fixed");
  const approved = open("T1", "X");
  expect(
    f.cli(
      "review sign --reviewer X --verdict PASS --review",
      approved,
      "--resolutions",
      JSON.stringify({ [issue]: ["checked"] }),
    ).ok,
  ).toBe(true);
  f.route("T2");
  f.prior("T2");
  f.sign("PASS", "T2");
  const brief = () =>
    f
      .handoff("--brief")
      .stateStore.reviews.find((r: { id: string }) => r.id === issue);
  expect(brief().foldedGaps.resolvedBy).toBe(approved);
  const next = open("T2", "N");
  expect(brief().gaps).toEqual([detail]);
  for (const verdict of ["PENDING", "FAIL"]) {
    expect(
      f.cli(
        "review sign --reviewer N --review",
        next,
        "--gaps",
        "other task only",
        "--verdict",
        verdict,
      ).ok,
    ).toBe(true);
    expect(brief().gaps).toEqual([detail]);
    expect(
      JSON.stringify(f.handoff("--brief").stateStore.reviews),
    ).not.toContain("other task only");
  }
  expect(f.report().deliveryVerdict).toBe("fail");
}, 20000);

test("unbound contributions follow the delivery, not the source of inherited evidence", () => {
  for (const contribution of ["author", "handoff"]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("problem");
    const issue = f.sign("FAIL").reviewId;
    f.put("work", "fixed");
    f.save("repair");
    const open = (candidate: string, reviewer: string) =>
      f.cli(
        "review open --base main --candidate",
        candidate,
        "--reviewer",
        reviewer,
      );
    const sign = (candidate: string, reviewer: string, proof = false) => {
      const result = open(candidate, reviewer);
      expect(result.ok).toBe(true);
      return f.cli(
        "review sign --verdict PASS --review",
        result.reviewId,
        "--reviewer",
        reviewer,
        ...(proof
          ? ["--resolutions", JSON.stringify({ [issue]: ["verified"] })]
          : []),
      );
    };
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    expect(sign(pin(), "W", true).resolved).toContain(issue);
    f.git("switch", "-qc", "side");
    f.put("extra", "retained");
    f.save("other work");
    const loose = f.cli(
      "candidate pin --author",
      contribution === "author" ? "W" : "B",
    );
    expect(loose.taskId).toBeNull();
    if (contribution === "handoff")
      expect(
        f.cli(
          "review handoff --paths extra --review",
          open(loose.candidateId, "W").reviewId,
        ).ok,
      ).toBe(true);
    f.put("continued", "additional");
    f.save("side update");
    const next = f.cli("candidate pin --author B");
    expect(next.taskId).toBeNull();
    expect(sign(next.candidateId, "N").ok).toBe(true);
    f.git("switch", "feat");
    expect(f.report().deliveryVerdict).toBe("pass");
    f.git("merge", "--ff-only", "side");
    const current = pin();
    expect(open(current, "W").error).toBe(
      contribution === "author"
        ? "author-cannot-self-review"
        : "reviewer-disqualified-for-candidate",
    );
    expect(sign(current, "Y").resolved).not.toContain(issue);
    expect(f.handoff("--brief").resume.rework).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(sign(current, "Z", true).resolved).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
  }
}, 30000);

test("a previous unbound author remains eligible after landing on the base", () => {
  const f = fixture();
  f.save("earlier contribution");
  expect(f.cli("candidate pin --author W").taskId).toBeNull();
  f.git("branch", "-f", "main", "HEAD");
  f.put("unrelated", "new change");
  f.save("new change");
  const { candidateId } = f.cli("candidate pin --author B");
  for (const args of [[], ["--base", "main"]]) {
    const review = f.cli(
      "review open --reviewer W --candidate",
      candidateId,
      ...args,
    );
    expect(review.ok).toBe(true);
    expect(
      f.cli("review sign --reviewer W --verdict PASS --review", review.reviewId)
        .ok,
    ).toBe(true);
  }
}, 15000);

test("a rewritten commit still contains its original unbound author's tree", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("base work");
  f.git("switch", "-qc", "side");
  f.put("extra", "authored on side");
  const original = f.save("side work");
  const loose = f.cli("candidate pin --author W");
  expect(loose.taskId).toBeNull();
  f.git("commit", "--amend", "-qm", "editorial");
  expect(f.git("rev-parse", "HEAD")).not.toBe(original);
  expect(f.git("rev-parse", "HEAD^{tree}")).toBe(loose.stagedTree);
  f.put("more", "other work");
  f.save("follow-up");
  f.git("switch", "feat");
  f.git("merge", "--ff-only", "side");
  const pin = f.cli("candidate pin --author A --task T1");
  expect(
    f.cli("review open --base main --reviewer W --candidate", pin.candidateId)
      .error,
  ).toBe("author-cannot-self-review");
  f.sign();
  expect(f.report().deliveryVerdict).toBe("pass");
}, 15000);

test("unmerged staged work sharing the same HEAD does not enter a delivery", () => {
  const f = fixture();
  f.route();
  f.prior();
  const shared = f.save("shared");
  f.sign();
  f.git("switch", "-qc", "side");
  f.put("extra", "side branch only");
  f.git("add", "extra");
  const loose = f.cli("candidate pin --author R");
  expect(loose.taskId).toBeNull();
  expect(loose.headSha).toBe(shared);
  expect(loose.stagedTree).not.toBe(loose.headTree);
  const transfer = f.cli(
    "review open --base main --reviewer W --candidate",
    loose.candidateId,
  );
  expect(
    f.cli("review handoff --paths extra --review", transfer.reviewId).ok,
  ).toBe(true);
  f.save("side");
  f.git("switch", "feat");
  expect(f.git("rev-parse", "HEAD")).toBe(shared);
  expect(f.handoff("--brief").resume.evidence.required).toEqual(["T1"]);
  expect(f.report().deliveryVerdict).toBe("pass");
  const pin = f.cli("candidate pin --author A --task T1");
  expect(
    f.cli("review open --base main --reviewer W --candidate", pin.candidateId)
      .ok,
  ).toBe(true);
  f.git("merge", "--ff-only", "side");
  const after = f.cli("candidate pin --author A --task T1");
  expect(
    f.cli("review open --base main --reviewer W --candidate", after.candidateId)
      .error,
  ).toBe("reviewer-disqualified-for-candidate");
  expect(
    f.cli("review open --base main --reviewer R --candidate", after.candidateId)
      .error,
  ).toBe("author-cannot-self-review");
}, 20000);

test("an extra file cannot drop a complete staged contribution or its failed review", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.put("obsolete", "delete me");
  f.put("mode", "mode change");
  f.save("shared");
  f.git("switch", "-qc", "other");
  f.route("T2");
  f.prior("T2");
  f.git("rm", "obsolete");
  f.put("[x].ts", "export const number = 41;");
  f.git("add", "[x].ts");
  f.git("update-index", "--chmod=+x", "mode");
  const side = f.cli("candidate pin --author W --task T2").candidateId;
  const issue = f.cli(
    "review open --base main --reviewer Z --candidate",
    side,
  ).reviewId;
  expect(
    f.cli("review sign --reviewer Z --verdict FAIL --gaps gap --review", issue)
      .ok,
  ).toBe(true);
  f.git("restore", "--staged", "--worktree", ".");
  f.git("switch", "feat");
  const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
  const open = () =>
    f.cli("review open --base main --reviewer W --candidate", pin());
  f.put("doc", "extra");
  f.put("[x].ts", "different");
  f.git("add", ".");
  f.git("rm", "obsolete");
  expect(open().ok).toBe(true);
  f.put("[x].ts", "export const number = 41;");
  f.git("add", "[x].ts");
  expect(open().ok).toBe(true);
  f.git("update-index", "--chmod=+x", "mode");
  expect(open().error).toBe("author-cannot-self-review");
  f.git("commit", "-qm", "staged work plus doc");
  f.put("[x].ts", "later edit");
  f.save("later");
  expect(open().error).toBe("author-cannot-self-review");
  f.sign();
  for (const h of [f.handoff(), f.handoff("--brief")]) {
    expect(h.resume.evidence.required).toContain("T2");
    expect(h.resume.failures.join(" ")).toContain(issue);
  }
  expect(f.report().deliveryVerdict).toBe("fail");
  expect(f.cli("gate integrate --task T1 --base main").ok).toBe(false);
  const current = f.cli("candidate pin --author B --task T2").candidateId;
  const fresh = f.cli(
    "review open --base main --reviewer X --candidate",
    current,
  );
  expect(fresh.ok).toBe(true);
  expect(
    f.cli(
      "review sign --reviewer X --verdict PASS --review",
      fresh.reviewId,
      "--resolutions",
      JSON.stringify({ [issue]: ["rechecked"] }),
    ).resolved,
  ).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
}, 30000);

test("an unbound staged author follows a larger commit only until it reaches the base", () => {
  const f = fixture();
  f.put("line", "contribution");
  f.git("add", "line");
  expect(f.cli("candidate pin --author W").taskId).toBeNull();
  f.put("doc", "extra");
  f.save("both");
  const open = () =>
    f.cli(
      "review open --base main --reviewer W --candidate",
      f.cli("candidate pin --author A").candidateId,
    );
  expect(open().error).toBe("author-cannot-self-review");
  f.git("branch", "-f", "main", "HEAD");
  f.put("later", "after landing");
  f.save("unrelated");
  expect(open().ok).toBe(true);
}, 15000);

test("a file replaced by a directory can be delivered with another file inside it", () => {
  for (const intact of [true, false]) {
    const f = fixture();
    f.route();
    f.prior();
    f.put("feature", "old file");
    f.save("old file");
    f.git("branch", "-f", "main", "HEAD");
    f.git("switch", "-qc", "other");
    f.route("T2");
    f.prior("T2");
    f.git("rm", "-q", "feature");
    mkdirSync(join(f.cwd, "feature"));
    f.put("feature/entry.ts", "export const enabled = false;");
    f.git("add", "feature/entry.ts");
    const side = f.cli("candidate pin --author W --task T2").candidateId;
    const issue = f.cli(
      "review open --base main --reviewer Z --candidate",
      side,
    ).reviewId;
    expect(
      f.cli(
        "review sign --reviewer Z --verdict FAIL --gaps gap --review",
        issue,
      ).ok,
    ).toBe(true);
    f.git("switch", "feat");
    f.put("feature/doc", "extra notes");
    if (!intact) f.put("feature/entry.ts", "export const enabled = true;");
    f.save("delivery");
    const id = f.cli("candidate pin --author A --task T1").candidateId;
    expect(
      f.cli("review open --base main --reviewer W --candidate", id).ok,
    ).toBe(!intact);
    const evidence = f.handoff().resume.evidence;
    expect(evidence.required.includes("T2")).toBe(intact);
    expect(evidence.failures.join().includes(issue)).toBe(intact);
    if (intact) {
      f.git("branch", "-f", "main", "HEAD");
      f.git("rm", "-q", "feature/doc");
      f.put("notes", "elsewhere");
      f.save("move only the notes");
      const next = f.cli("candidate pin --author A --task T1").candidateId;
      expect(
        f.cli("review open --base main --reviewer W --candidate", next).ok,
      ).toBe(true);
      expect(f.handoff().resume.evidence.required).toEqual(["T1"]);
    }
  }
}, 20000);

test("a moving baseline excludes only staged changes already present there", () => {
  for (const landed of [false, true]) {
    const f = fixture();
    f.put("past\tfile", "already on main");
    f.git("add", "past\tfile");
    expect(f.cli("candidate pin --author Q").taskId).toBeNull();
    f.route();
    f.prior();
    f.save("fork");
    f.git("branch", "-f", "main", "HEAD");
    f.git("switch", "-qc", "other");
    f.route("T2");
    f.prior("T2");
    f.put("x.ts", "export const value = 41;");
    f.git("add", "x.ts");
    const side = f.cli("candidate pin --author W --task T2").candidateId;
    const issue = f.cli(
      "review open --base main --reviewer Z --candidate",
      side,
    ).reviewId;
    expect(
      f.cli(
        "review sign --reviewer Z --verdict FAIL --gaps gap --review",
        issue,
      ).ok,
    ).toBe(true);
    f.git("switch", "feat");
    f.put("doc", "additional");
    f.save("both");
    f.git("switch", "-qc", "advance", "main");
    f.put("independent", "main advances");
    if (landed) f.put("x.ts", "export const value = 41;");
    f.save("advance");
    f.git("branch", "-f", "main", "HEAD");
    f.git("switch", "feat");
    const id = f.cli("candidate pin --author A --task T1").candidateId;
    expect(
      f.cli("review open --base main --reviewer Q --candidate", id).ok,
    ).toBe(true);
    expect(
      f.cli("review open --base main --reviewer W --candidate", id).ok,
    ).toBe(landed);
    const evidence = f.handoff().resume.evidence;
    expect(evidence.required.includes("T2")).toBe(!landed);
    expect(evidence.failures.join().includes(issue)).toBe(!landed);
  }
}, 20000);

test("unrelated commits on main cannot erase a preserved staged contribution", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("start");
  f.git("branch", "-f", "main", "HEAD");
  f.git("switch", "-qc", "other");
  f.route("T2");
  f.prior("T2");
  f.put("activation.ts", "export const enabled = true;");
  f.git("add", "activation.ts");
  const side = f.cli("candidate pin --author W --task T2").candidateId;
  const issue = f.cli(
    "review open --base main --reviewer Z --candidate",
    side,
  ).reviewId;
  expect(
    f.cli("review sign --reviewer Z --verdict FAIL --gaps gap --review", issue)
      .ok,
  ).toBe(true);
  f.git("switch", "feat");
  for (const name of ["first", "second"]) {
    f.put(name, "notes");
    f.git("add", name);
    f.git("commit", "-qm", name, "--only", "--", name);
  }
  f.git("branch", "-f", "main", "HEAD");
  for (const committed of [false, true]) {
    if (committed) f.git("commit", "-qm", "original staged contribution");
    const id = f.cli("candidate pin --author A --task T1").candidateId;
    expect(
      f.cli("review open --base main --reviewer W --candidate", id).error,
    ).toBe("author-cannot-self-review");
    const evidence = f.handoff().resume.evidence;
    expect(evidence.required).toContain("T2");
    expect(evidence.failures.join()).toContain(issue);
  }
}, 15000);

test("advancing main cannot revive a proof by a registered author of an earlier commit", () => {
  for (const state of ["completed", "active", "unbound"]) {
    const bound = state !== "unbound";
    const f = fixture();
    f.route();
    f.prior();
    f.put("extra.ts", "export const feature = true;");
    const earlier = f.save("contribution");
    f.put("more", "problem");
    f.save("problem");
    const issue = f.sign("FAIL").reviewId;
    f.put("more", "additional");
    f.save("combined");
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    const open = (person: string) =>
      f.cli("review open --base main --reviewer", person, "--candidate", pin());
    const sign = (person: string, check: boolean) =>
      f.cli(
        "review sign --verdict PASS --reviewer",
        person,
        "--review",
        open(person).reviewId,
        ...(check
          ? ["--resolutions", JSON.stringify({ [issue]: ["checked"] })]
          : []),
      );
    expect(sign("W", true).resolved).toContain(issue);
    f.git("switch", "-qc", "other", earlier);
    if (bound) {
      f.route("T2");
      f.prior("T2");
    }
    expect(
      f.cli("candidate pin --author W", ...(bound ? ["--task", "T2"] : [])).ok,
    ).toBe(true);
    const delivered = state === "completed" ? f.sign("PASS", "T2") : null;
    f.git("switch", "feat");
    expect(open("W").error).toBe("author-cannot-self-review");
    f.git("branch", "-f", "main", earlier);
    if (delivered) {
      f.git("switch", "other");
      expect(
        f.cli(
          "review reconcile --task T2 --target-ref refs/heads/main --candidate",
          delivered.candidateId,
          "--landed",
          earlier,
          "--base",
          f.base,
        ).ok,
      ).toBe(true);
      f.git("switch", "feat");
      expect(
        f.cli("review open --reviewer W --base", f.base, "--candidate", pin())
          .error,
      ).toBe("author-cannot-self-review");
      expect(open("W").ok).toBe(true);
    }
    f.put("later", "unrelated");
    f.save("notes");
    expect(sign("X", false).resolved).not.toContain(issue);
    const e = f.handoff("--brief").resume.evidence;
    expect(e.required).toEqual(["T1"]);
    expect(e.failures.join()).toContain(issue);
    expect(f.cli("gate integrate --task T1 --base main").ok).toBe(false);
    expect(sign("Y", true).resolved).toContain(issue);
    expect(f.cli("gate integrate --task T1 --base main").ok).toBe(true);
  }
}, 30000);

test("an original approval also checks a staged subset discovered later", () => {
  const f = fixture();
  f.route();
  f.prior();
  const shared = f.save("shared");
  const issue = f.sign("FAIL").reviewId;
  const code = "export const activation = true;";
  f.put("feature.ts", code);
  f.put("doc", "extra");
  f.git("add", ".");
  const staged = f.cli("candidate pin --author A --task T1").candidateId;
  const proof = f.cli(
    "review open --base main --reviewer W --candidate",
    staged,
  );
  expect(
    f.cli(
      "review sign --verdict PASS --reviewer W --review",
      proof.reviewId,
      "--resolutions",
      JSON.stringify({ [issue]: ["checked"] }),
    ).resolved,
  ).toContain(issue);
  f.put("feature.ts", code + " // changed");
  f.save("later version");
  f.git("switch", "-qc", "other", shared);
  f.route("T2");
  f.prior("T2");
  f.put("feature.ts", code);
  f.git("add", "feature.ts");
  expect(f.cli("candidate pin --author W --task T2").ok).toBe(true);
  f.save("side");
  f.git("switch", "feat");
  expect(
    f.cli("review open --base main --reviewer W --candidate", staged).error,
  ).toBe("author-cannot-self-review");
  f.sign();
  expect(f.handoff("--brief").resume.rework).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("fail");
}, 15000);

test("the current staged tree includes a joint task even before its first review", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("original");
  f.git("switch", "-qc", "side");
  f.route("T2");
  f.prior("T2");
  f.put("extra", "W's contribution");
  f.save("other task");
  const other = f.cli("candidate pin --author W --task T2");
  f.git("switch", "feat");
  const pin = () => f.cli("candidate pin --author A --task T1");
  const open = (id: string, name: string) =>
    f.cli("review open --base main --candidate", id, "--reviewer", name);
  expect(open(pin().candidateId, "W").ok).toBe(true);
  f.git("merge", "--squash", "side");
  const staged = pin();
  expect(staged.headSha).not.toBe(other.headSha);
  expect(staged.stagedTree).toBe(other.stagedTree);
  expect(open(staged.candidateId, "W").error).toBe("author-cannot-self-review");
  expect(f.handoff().resume.evidence.required.sort()).toEqual(["T1", "T2"]);
  expect(open(staged.candidateId, "X").ok).toBe(true);
  f.save("combined");
  const committed = pin();
  expect(committed.headSha).not.toBe(staged.headSha);
  expect(committed.stagedTree).toBe(staged.stagedTree);
  expect(open(committed.candidateId, "W").error).toBe(
    "author-cannot-self-review",
  );
}, 15000);

test("an inherited staged approval rechecks authors of its own tree even after more edits", () => {
  const f = fixture();
  f.route();
  f.prior();
  const start = f.save("original");
  const issue = f.sign("FAIL").reviewId;
  const approve = (name: string, proof: boolean) => {
    const pin = f.cli("candidate pin --author A --task T1");
    const review = f.cli(
      "review open --base main --candidate",
      pin.candidateId,
      "--reviewer",
      name,
    );
    const signed = f.cli(
      "review sign --verdict PASS --review",
      review.reviewId,
      "--reviewer",
      name,
      ...(proof
        ? ["--resolutions", JSON.stringify({ [issue]: ["verified"] })]
        : []),
    );
    expect(signed.ok).toBe(true);
    return signed;
  };
  f.put("extra", "change");
  f.git("add", "extra");
  const proof = approve("W", true);
  expect(proof.resolved).toContain(issue);
  f.put("more", "other work");
  f.save("commit both");
  f.git("switch", "-qc", "side", start);
  f.route("T2");
  f.prior("T2");
  f.put("extra", "change");
  f.save("record prior authorship");
  const side = f.cli("candidate pin --author W --task T2");
  expect(side.stagedTree).toBe(proof.candidateTree);
  f.git("switch", "feat");
  expect(approve("X", false).resolved).not.toContain(issue);
  expect(f.report().deliveryVerdict).toBe("fail");
  expect(approve("Y", true).resolved).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
}, 20000);

test("a task named only at review open identifies both the original tree and its earlier author", () => {
  const f = fixture();
  f.route();
  f.prior();
  const start = f.save("original");
  const issue = f.sign("FAIL").reviewId;
  const open = (candidate: string, task: string, reviewer: string) =>
    f.cli(
      "review open --base main --candidate",
      candidate,
      "--task",
      task,
      "--reviewer",
      reviewer,
    );
  const approve = (name: string, proof: boolean) => {
    const pin = f.cli("candidate pin --author A --task T1");
    const review = open(pin.candidateId, "T1", name);
    const signed = f.cli(
      "review sign --verdict PASS --review",
      review.reviewId,
      "--reviewer",
      name,
      ...(proof
        ? ["--resolutions", JSON.stringify({ [issue]: ["checked"] })]
        : []),
    );
    expect(signed.ok).toBe(true);
    return signed;
  };
  f.put("extra", "contribution");
  f.put("examples", "cases");
  f.git("add", ".");
  const proof = approve("W", true);
  f.put("more", "additional");
  f.save("combined");
  f.git("switch", "-qc", "side", start);
  f.put("extra", "contribution");
  f.save("side work");
  const author = f.cli("candidate pin --author W");
  f.put("examples", "cases");
  f.save("cases");
  const example = f.cli("candidate pin --author B");
  expect(author.taskId).toBeNull();
  expect(example.taskId).toBeNull();
  expect(example.stagedTree).toBe(proof.candidateTree);
  f.route("T2");
  f.prior("T2");
  expect(open(author.candidateId, "T2", "U").ok).toBe(true);
  expect(open(example.candidateId, "T2", "V").ok).toBe(true);
  expect(open(example.candidateId, "T2", "W").error).toBe(
    "author-cannot-self-review",
  );
  f.git("switch", "feat");
  expect(approve("X", false).resolved).not.toContain(issue);
  expect(f.handoff("--brief").resume.rework).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("fail");
  expect(approve("Y", true).resolved).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("pass");
}, 20000);

test("task authors identified at review open cannot supply the prior approval either", () => {
  const f = fixture();
  f.save("plan");
  const loose = f.cli("candidate pin --author D");
  expect(loose.taskId).toBeNull();
  f.route();
  expect(f.prior().ok).toBe(true);
  expect(
    f.cli(
      "review open --task T1 --base main --reviewer X --candidate",
      loose.candidateId,
    ).ok,
  ).toBe(true);
  expect(f.prior().error).toBe("author-cannot-self-sign-prior-review");
  expect(f.handoff().resume.action).toBe("prior_review");
  expect(f.report().evidence.missing).toContain(
    "missing-non-author-prior-review:T1",
  );
}, 12000);

test("another review can associate an earlier handoff with multiple tasks after clearance", () => {
  for (const actor of ["W", "Z"]) {
    const f = fixture();
    f.route();
    f.prior();
    f.put("work", "prior work");
    f.save("work");
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    const open = (id: string, name: string, ...args: string[]) =>
      f.cli(
        "review open --base main --candidate",
        id,
        "--reviewer",
        name,
        ...args,
      );
    const original = open(pin(), "W");
    expect(
      f.cli("review handoff --paths work --review", original.reviewId).ok,
    ).toBe(true);
    f.put("work", "replacement");
    f.save("clean");
    const clean = pin();
    expect(
      f.cli(
        "review clearance --contributor W --reviewer Z --task T1 --evidence removed --candidate",
        clean,
      ).ok,
    ).toBe(true);
    const approved = open(clean, "W");
    expect(
      f.cli(
        "review sign --reviewer W --verdict PASS --review",
        approved.reviewId,
      ).ok,
    ).toBe(true);
    f.git("switch", "-qc", "side", f.base);
    f.put("tmp", "side contribution");
    f.save("separate");
    const loose = f.cli("candidate pin --author B");
    expect(loose.taskId).toBeNull();
    const transfer = open(loose.candidateId, actor);
    expect(
      f.cli("review handoff --paths tmp --review", transfer.reviewId).ok,
    ).toBe(true);
    expect(open(loose.candidateId, "X", "--task", "T2").ok).toBe(true);
    f.git("switch", "feat");
    expect(f.report().deliveryVerdict).toBe("pass");
    expect(open(loose.candidateId, "Y", "--task", "T1").ok).toBe(true);
    expect(open(clean, "W").error).toBe("reviewer-disqualified-for-candidate");
    expect(f.report().deliveryVerdict).not.toBe("pass");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("pass");
  }
}, 30000);

test("a task linked by another review also disqualifies a reviewer who already handed off", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.put("work", "current");
  f.save("current");
  const clean = f.cli("candidate pin --author A --task T1").candidateId;
  const open = () =>
    f.cli("review open --base main --reviewer W --task T1 --candidate", clean);
  const held = open();
  f.git("switch", "-qc", "other", f.base);
  f.put("tmp", "other");
  f.save("other");
  const side = f.cli("candidate pin --author B").candidateId;
  const first = f.cli(
    "review open --base main --reviewer W --task T2 --candidate",
    side,
  );
  expect(f.cli("review handoff --paths tmp --review", first.reviewId).ok).toBe(
    true,
  );
  f.git("switch", "feat");
  expect(open().ok).toBe(true);
  expect(
    f.cli("review open --base main --reviewer X --task T1 --candidate", side)
      .ok,
  ).toBe(true);
  expect(open().error).toBe("reviewer-disqualified-for-candidate");
  expect(
    f.cli("review sign --reviewer W --verdict PASS --review", held.reviewId)
      .error,
  ).toBe("reviewer-disqualified-for-candidate");
  f.sign();
  expect(f.report().deliveryVerdict).toBe("pass");
}, 15000);

function clearedReview() {
  const f = fixture();
  f.route();
  f.prior();
  f.save("finding");
  const issue = f.sign("FAIL").reviewId;
  const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
  const open = (id: string) =>
    f.cli("review open --base main --reviewer W --candidate", id);
  const handoff = (id: string, path: string) =>
    expect(
      f.cli("review handoff --review", open(id).reviewId, "--paths", path).ok,
    ).toBe(true);
  f.put("work", "export const perform = () => 17;");
  f.save("contribution");
  const initial = pin();
  handoff(initial, "work");
  function replace() {
    f.put("work", "export const perform = () => 34;");
    f.save("replacement");
    const clean = pin();
    expect(
      f.cli(
        "review clearance --contributor W --reviewer Z --task T1 --evidence replaced --candidate",
        clean,
      ).ok,
    ).toBe(true);
    return clean;
  }
  return { ...f, initial, issue, open, handoffToOther: handoff, replace };
}

test("linking an older handoff after clearance cannot extend what was cleared", () => {
  for (const retained of [true, false]) {
    const f = clearedReview();
    f.git("switch", "-qc", "other", f.base);
    f.put("extra.ts", "export function announce(){ return 'ready' }");
    f.save("side");
    const loose = f.cli("candidate pin --author B");
    expect(loose.taskId).toBeNull();
    f.handoffToOther(loose.candidateId, "extra.ts");
    f.git("switch", "feat");
    if (retained) f.git("restore", "--source=other", "--", "extra.ts");
    const clean = f.replace();
    expect(
      f.cli(
        "review open --base main --reviewer X --task T1 --candidate",
        f.initial,
      ).ok,
    ).toBe(true);
    expect(f.open(clean).ok).toBe(!retained);
    expect(
      f.cli(
        "review open --base main --reviewer Y --task T1 --candidate",
        loose.candidateId,
      ).ok,
    ).toBe(true);
    expect(f.open(clean).error).toBe("reviewer-disqualified-for-candidate");
  }
}, 30000);

test("inherited evidence cannot clear work restored after the verified replacement", () => {
  const f = clearedReview();
  const clean = f.replace();
  expect(
    f.cli(
      "review sign --reviewer W --verdict PASS --review",
      f.open(clean).reviewId,
      "--resolutions",
      JSON.stringify({ [f.issue]: ["checked"] }),
    ).resolved,
  ).toContain(f.issue);
  const replacement = f.git("rev-parse", "HEAD");
  f.put("extra", "independent");
  f.save("later");
  f.sign();
  expect(f.report().deliveryVerdict).toBe("pass");
  f.git("revert", "--no-edit", replacement);
  f.sign();
  expect(f.handoff("--brief").resume.rework).toContain(f.issue);
  expect(f.report().deliveryVerdict).toBe("fail");
}, 20000);

test("an edited restoration needs fresh evidence after an author or handoff clearance", () => {
  for (const kind of ["author", "handoff", "moved"]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("original");
    const issue = f.sign("FAIL").reviewId;
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    const open = (r: string) =>
      f.cli("review open --base main --reviewer", r, "--candidate", pin())
        .reviewId;
    const sample =
      "export const firstValue = 72;\nexport const otherValue = 56;\n";
    f.put("feature.ts", sample);
    f.save("contribution");
    if (kind === "author")
      expect(f.cli("candidate pin --author W --task T1").ok).toBe(true);
    else
      expect(
        f.cli("review handoff --paths feature.ts --review", open("W")).ok,
      ).toBe(true);
    f.put("feature.ts", "export const replacement = 12;\n");
    f.save("removed");
    expect(
      f.cli(
        "review clearance --task T1 --contributor W --reviewer U --evidence removed --candidate",
        pin(),
      ).ok,
    ).toBe(true);
    const resolve = (r: string) =>
      f.cli(
        "review sign --verdict PASS --reviewer",
        r,
        "--review",
        open(r),
        "--resolutions",
        JSON.stringify({ [issue]: ["verified"] }),
      );
    expect(resolve("W").resolved).toContain(issue);
    f.put("doc", "unrelated");
    f.save("notes");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("pass");
    f.put(
      kind === "moved" ? "elsewhere.ts" : "feature.ts",
      sample + "// new note\n",
    );
    f.save("edited restoration");
    f.sign();
    expect(f.handoff("--brief").resume.rework).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(f.cli("gate integrate --task T1 --base main").ok).toBe(false);
    expect(resolve("Y").resolved).toContain(issue);
    expect(f.report().deliveryVerdict).toBe("pass");
  }
}, 45000);

test("cleared staged authors retain evidence only while their work stays removed", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.save("original");
  const issue = f.sign("FAIL").reviewId;
  f.put("feature.ts", "export const choice = 1;");
  f.git("add", "feature.ts");
  expect(f.cli("candidate pin --author W --task T1").ok).toBe(true);
  f.save("staged contribution");
  f.put("feature.ts", "export const choice = 2;");
  f.save("replacement");
  const id = f.cli("candidate pin --author A --task T1").candidateId;
  expect(
    f.cli(
      "review clearance --task T1 --contributor W --reviewer U --evidence removed --candidate",
      id,
    ).ok,
  ).toBe(true);
  const proof = f.cli("review open --base main --reviewer W --candidate", id);
  expect(
    f.cli(
      "review sign --verdict PASS --reviewer W --review",
      proof.reviewId,
      "--resolutions",
      JSON.stringify({ [issue]: ["checked"] }),
    ).resolved,
  ).toContain(issue);
  f.put("doc", "unrelated");
  f.save("notes");
  f.sign();
  expect(f.report().deliveryVerdict).toBe("pass");
  f.put("feature.ts", "export const choice = 1;");
  f.save("restored");
  f.sign();
  expect(f.handoff().resume.rework).toContain(issue);
  expect(f.report().deliveryVerdict).toBe("fail");
}, 15000);

test("untracked handoff survives a move with edits, including legacy blob evidence", () => {
  for (const target of [
    "hidden.ts",
    'a"test.ts',
    "copy.ts",
    "a\tcopy.ts",
    "legacy.ts",
  ]) {
    const legacy = target === "legacy.ts";
    const f = fixture();
    f.route();
    f.prior();
    f.put(".gitattributes", "hidden.ts -diff\n");
    f.save("original");
    const issue = f.sign("FAIL").reviewId;
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    const open = () =>
      f.cli("review open --base main --reviewer W --candidate", pin()).reviewId;
    const id = open();
    const original =
      "export const firstValue = 72;\nexport const otherValue = 56;\n";
    f.put("feature.ts", original);
    expect(f.cli("review handoff --paths feature.ts --review", id).ok).toBe(
      true,
    );
    f.save("contribution");
    f.put("feature.ts", "export const replacement = 5;\n");
    f.save("replacement");
    expect(
      f.cli(
        "review clearance --task T1 --contributor W --reviewer U --evidence removed --candidate",
        pin(),
      ).ok,
    ).toBe(true);
    expect(
      f.cli(
        "review sign --verdict PASS --reviewer W --review",
        open(),
        "--resolutions",
        JSON.stringify({ [issue]: ["checked"] }),
      ).resolved,
    ).toContain(issue);
    f.put("unrelated", "export const unrelatedValue = 3;");
    f.save("independent");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("pass");
    const db = new Database(join(f.ledger, "state.sqlite"));
    try {
      const row = db
        .query(
          "SELECT added_lines_json FROM review_disqualifications WHERE review_id=?",
        )
        .get(id) as { added_lines_json: string };
      expect(JSON.parse(row.added_lines_json)["feature.ts"]).toHaveLength(2);
      if (legacy)
        db.query(
          "UPDATE review_disqualifications SET added_lines_json='{}' WHERE review_id=?",
        ).run(id);
    } finally {
      db.close();
    }
    expect(f.report().deliveryVerdict).toBe("pass");
    f.put(target, original + "// changed\n");
    f.save("moved");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("fail");
    expect(f.handoff().resume.rework).toContain(issue);
    if (target === "hidden.ts") {
      f.put(".git/info/attributes", "hidden.ts diff\n");
      expect(f.report().deliveryVerdict).toBe("fail");
    }
  }
}, 45000);

test("restoring a short module under another name or restoring a deletion invalidates inheritance", () => {
  for (const removed of [false, true]) {
    const f = fixture();
    f.route();
    f.prior();
    f.put("limit.ts", "export const limit = 8");
    f.save("initial");
    const issue = f.sign("FAIL").reviewId;
    const open = () =>
      f.cli(
        "review open --base main --reviewer W --candidate",
        f.cli("candidate pin --author A --task T1").candidateId,
      ).reviewId;
    if (removed) f.git("rm", "limit.ts");
    else f.put("limit.ts", "export const limit = 2");
    f.save("prior implementation");
    expect(f.cli("review handoff --review", open()).ok).toBe(true);
    f.put("limit.ts", "export const limit = 10");
    const clean = f.save("replacement");
    expect(
      f.cli(
        "review clearance --contributor W --reviewer Z --task T1 --evidence replaced --candidate",
        f.cli("candidate pin --author A --task T1").candidateId,
      ).ok,
    ).toBe(true);
    expect(
      f.cli(
        "review sign --reviewer W --verdict PASS --review",
        open(),
        "--resolutions",
        JSON.stringify({ [issue]: ["verified"] }),
      ).resolved,
    ).toContain(issue);
    f.git("revert", "--no-edit", clean);
    if (!removed) f.git("mv", "limit.ts", "threshold.ts");
    f.put("notes", "independent");
    f.save("follow-up");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("fail");
  }
}, 30000);

test("a path-limited handoff allows later owners to revert their own edits elsewhere", () => {
  const f = fixture();
  f.route();
  f.prior();
  f.put("notes", "original description");
  f.save("original");
  const issue = f.sign("FAIL").reviewId;
  const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
  const open = (id: string) =>
    f.cli("review open --base main --reviewer W --candidate", id).reviewId;
  f.put("limit", "low");
  f.save("contribution");
  expect(f.cli("review handoff --paths limit --review", open(pin())).ok).toBe(
    true,
  );
  f.put("limit", "high");
  f.put("notes", "changed by someone else");
  f.save("replacement");
  const clean = pin();
  expect(
    f.cli(
      "review clearance --contributor W --reviewer Z --task T1 --evidence replaced --candidate",
      clean,
    ).ok,
  ).toBe(true);
  expect(
    f.cli(
      "review sign --reviewer W --verdict PASS --review",
      open(clean),
      "--resolutions",
      JSON.stringify({ [issue]: ["verified"] }),
    ).resolved,
  ).toContain(issue);
  f.put("notes", "original description");
  f.save("restore notes only");
  f.sign();
  expect(f.report().deliveryVerdict).toBe("pass");
}, 15000);

test("a handoff on an open review covers later restoration of deletions, mode changes and links", () => {
  for (const change of ["deletion", "mode", "link"]) {
    const f = fixture();
    f.route();
    f.prior();
    f.save("finding");
    const issue = f.sign("FAIL").reviewId;
    const pin = () => f.cli("candidate pin --author A --task T1").candidateId;
    const open = (id: string) =>
      f.cli("review open --base main --reviewer W --candidate", id).reviewId;
    f.put(change === "link" ? "policy" : "action", "#!/bin/sh\nexit 0\n");
    const before = f.save("unmodified");
    const waiting = open(pin());
    if (change === "deletion") f.git("rm", "action");
    else if (change === "link") symlinkSync("policy", join(f.cwd, "action"));
    else f.git("update-index", "--chmod=+x", "action");
    expect(
      f.cli("review handoff --paths action --review", waiting).changedPaths,
    ).toEqual(["action"]);
    if (change === "link") f.git("add", "action");
    f.git("commit", "-qm", "reviewer's change");
    const contribution = f.git("rev-parse", "HEAD");
    f.git(
      "restore",
      "--source=" + before,
      "--staged",
      "--worktree",
      "--",
      "action",
    );
    f.put("readme", "independent");
    f.save("verified replacement");
    const clean = pin();
    expect(
      f.cli(
        "review clearance --contributor W --reviewer Z --task T1 --evidence restored --candidate",
        clean,
      ).ok,
    ).toBe(true);
    expect(
      f.cli(
        "review sign --reviewer W --verdict PASS --review",
        open(clean),
        "--resolutions",
        JSON.stringify({ [issue]: ["verified"] }),
      ).resolved,
    ).toContain(issue);
    f.put("readme", "another edit");
    f.save("independent edit");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("pass");
    f.git(
      "restore",
      "--source=" + contribution,
      "--staged",
      "--worktree",
      "--",
      "action",
    );
    f.git("commit", "-qm", "restore change");
    f.sign();
    expect(f.report().deliveryVerdict).toBe("fail");
  }
}, 30000);
