import { expect, test } from "bun:test";
import { fixture } from "./task-resume-fixture.ts";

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
