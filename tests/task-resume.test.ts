import { createHandoff } from "../src/dn/handoff.ts";
import { mergeTreeResult } from "../src/dn/gates.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fixtureJson } from "./fixture-process.ts";
import { fixture } from "./task-resume-fixture.ts";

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
