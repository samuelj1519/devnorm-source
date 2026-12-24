import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fixture } from "./task-resume-fixture.ts";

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
