import { expect, test } from "bun:test";
import { fixture } from "./task-resume-fixture.ts";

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
