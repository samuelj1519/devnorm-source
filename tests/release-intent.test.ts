import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, tag } from "./release-intent-fixture.ts";

test("A1 failed preview retry remains read-only; execute verifies the plan and local writes stay local", async () => {
  const f = await fixture();
  const before = f.snapshot();
  renameSync(f.k, f.k + ".offline");
  const failure = f.run([...f.args, "--dry-run"], false);
  renameSync(f.k + ".offline", f.k);
  expect(failure.stage).toBe("kit");
  expect(failure.kitReadback.observedState).toBe("unknown");
  expect(failure.resumeCommand).toContain("--dry-run");
  expect(failure.retryCommand).toBe(failure.resumeCommand);
  expect(failure.executeCommand).toBeUndefined();
  expect(f.snapshot()).toEqual(before);
  const preview = f.run(failure.retryCommand, true);
  expect(preview.resumeCommand).toBeUndefined();
  expect(preview.sourceReadback.observedState).toBe("missing");
  expect(preview.kitReadback.observedState).toBe("empty");
  expect(preview.executeArgs).toContain("--expect-plan");
  expect(preview.executeArgs).toContain(f.source);
  expect(preview.executeArgs).toContain(f.kit);
  expect(f.run(preview.retryArgs, true).planHash).toBe(preview.planHash);
  expect(f.snapshot()).toEqual(before);
  f.git(f.root, "init", "--bare", join(f.root, "other.git"));
  f.git(f.kit, "remote", "set-url", "delivery", join(f.root, "other.git"));
  expect(f.run(preview.executeCommand, false).error).toMatch(/plan/i);
  f.git(f.kit, "remote", "set-url", "delivery", f.k);
  expect(f.run([...preview.executeArgs, "--sign"], false).error).toMatch(
    /plan/i,
  );
  expect(f.snapshot()).toEqual(before);
  f.git(f.source, "push", "upstream", f.mid + ":refs/heads/main");
  const advanced = f.snapshot();
  expect(f.run(preview.executeArgs, false).error).toMatch(/plan/i);
  expect(f.snapshot()).toEqual(advanced);
  const local = f.run([...f.args, "--dry-run", "--local"], true);
  expect(local.executeMode).toBe("local");
  expect(local.resumeCommand).toBe(local.executeCommand);
  expect(f.run(local.retryCommand, true).planHash).toBe(local.planHash);
  expect(f.snapshot()).toEqual(advanced);
  const executed = f.run(local.executeCommand, true);
  expect(executed.mode).toBe("local");
  expect(f.git(f.kit, "rev-parse", tag + "^{}")).toBe(executed.kitCommit);
  expect(f.git(f.source, "rev-parse", tag + "^{}")).toBe(f.sourceCommit);
  expect([f.refs(f.s), f.refs(f.k)]).toEqual(advanced.refs.slice(2));
}, 90000);

test("A2 cross-clone resume checks identity, survives Kit rejection, then only reads completed refs", async () => {
  const a = await fixture(),
    b = await fixture();
  expect(a.sourceCommit).toBe(b.sourceCommit);
  const original = b.snapshot();
  const hook = a.hook(a.k, "pre-receive", 'touch "$PWD/rejected"; exit 1');
  const marker = join(a.k, "rejected");
  const before = a.snapshot();
  const brokenArchive = a.shim(
    'if [ "$1" = archive ]; then echo archive-probe >&2; exit 72; fi',
  );
  expect(() => a.failedPush(a.args, "kit", "rejected", brokenArchive)).toThrow(
    /preflight.*git archive.*exit 72.*archive-probe/,
  );
  expect(a.snapshot().refs).toEqual(before.refs);
  expect(existsSync(a.receipt)).toBe(false);
  expect(existsSync(marker)).toBe(false);

  const partial = a.failedPush(a.args, "kit", "rejected");
  expect(existsSync(marker)).toBe(true);
  expect(a.git(a.s, "rev-parse", "refs/heads/main")).toBe(a.sourceCommit);
  expect(a.git(a.s, "rev-parse", tag + "^{}")).toBe(a.sourceCommit);
  expect(a.refs(a.k)).toBe("");
  expect(partial.sourceReadback.outcome).toBe("confirmed");
  expect(partial.sourceReadback.observedState).toBe("complete");
  expect(partial.kitReadback.outcome).toBe("rejected");
  expect(partial.resumeArgs).toContain("--resume");
  expect(partial.resumeArgs).toContain(partial.opId);
  expect(partial.resumeArgs).toContain(a.source);
  expect(partial.resumeArgs).toContain(a.kit);
  const saved = a.snapshot();
  const data = readFileSync(a.receipt, "utf8");
  renameSync(a.receipt, a.receipt + ".missing");
  expect(a.run(partial.resumeArgs, false).error).toMatch(/intent|operation/i);
  writeFileSync(a.receipt, "{}");
  expect(a.run(partial.resumeArgs, false).error).toMatch(/intent|operation/i);
  writeFileSync(a.receipt, data);
  expect(a.run([...partial.resumeArgs, "--local"], false).error).toMatch(
    /mismatch/i,
  );
  expect(a.snapshot()).toEqual(saved);
  renameSync(hook, hook + ".disabled");
  const finished = b.run(partial.resumeCommand, true);
  expect(finished.opId).toBe(partial.opId);
  expect(b.snapshot()).toEqual(original);
  expect(existsSync(a.receipt)).toBe(false);
  const archive = join(
    a.source,
    ".cache/release-intents/completed",
    partial.opId + ".json",
  );
  const terminal = readFileSync(archive, "utf8");
  writeFileSync(a.receipt, data);
  expect(a.run(partial.resumeArgs, false).error).toMatch(/conflict/i);
  expect(readFileSync(a.receipt, "utf8")).toBe(data);
  writeFileSync(a.receipt, terminal);
  expect(a.run(partial.resumeArgs, true).opId).toBe(partial.opId);
  expect(existsSync(a.receipt)).toBe(false);
  renameSync(archive, a.receipt);
  expect(a.run(partial.resumeArgs, true).opId).toBe(partial.opId);
  expect(readFileSync(archive, "utf8")).toBe(terminal);
  const after = a.snapshot();
  expect(a.run(partial.resumeArgs, true).kitReadback.outcome).toBe("confirmed");
  expect(a.snapshot()).toEqual(after);
  a.git(a.k, "update-ref", "-d", "refs/tags/" + tag);
  const changed = a.snapshot();
  expect(a.run(partial.resumeArgs, false).kitReadback.outcome).toBe("conflict");
  expect(a.snapshot()).toEqual(changed);
}, 90000);

for (const side of ["source", "kit"] as const) {
  test(
    "A2 lost " + side + " readback never repeats an effective push",
    async () => {
      const f = await fixture();
      const remote = side === "source" ? f.s : f.k;
      for (const repo of [f.s, f.k])
        f.hook(repo, "post-receive", 'echo applied >> "$PWD/effects"');
      const trace = f.shim(`
if [ "$1" = ls-remote ] && [ -f "${remote}/effects" ]; then
  for arg in "$@"; do if [ "$arg" = "${remote}" ]; then exit 1; fi; done
fi`);
      const first = f.failedPush(f.args, side, "unknown", trace);
      expect(first[side + "Readback"].outcome).toBe("unknown");
      if (side === "source") expect(f.refs(f.k)).toBe("");
      const during = f.snapshot();
      expect(
        f.run(first.resumeArgs, false, trace)[side + "Readback"].outcome,
      ).toBe("unknown");
      expect(f.snapshot()).toEqual(during);
      const completed = f.run(first.resumeArgs, true);
      expect(completed.opId).toBe(first.opId);
      for (const repo of [f.s, f.k])
        expect(readFileSync(join(repo, "effects"), "utf8")).toBe("applied\n");
    },
    90000,
  );
}
