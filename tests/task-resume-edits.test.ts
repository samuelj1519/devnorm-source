import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { fixture } from "./task-resume-fixture.ts";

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
