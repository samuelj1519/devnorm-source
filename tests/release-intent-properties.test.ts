import { expect, test } from "bun:test";
import { cpSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { buildKit } from "../src/kit/build.ts";
import { fixture, gitBin, tag, version } from "./release-intent-fixture.ts";

test("release properties: rejection remains recoverable with either local tag missing or a lost readback", async () => {
  const f = await fixture(),
    caller = await fixture();
  expect(caller.sourceCommit).toBe(f.sourceCommit);
  const untouched = caller.snapshot();
  const tracked = "refs/remotes/upstream/main";
  expect(f.git(f.source, "rev-parse", tracked)).toBe(f.guardBase);
  const preview = f.run(
    [...f.args.map((a) => (a === f.guardBase ? tracked : a)), "--dry-run"],
    true,
  );
  expect(preview.executeArgs).toContain(f.guardBase);
  let next = preview.executeArgs;
  for (const remote of [f.s, f.k]) {
    const side = remote === f.s ? "source" : "kit";
    const hook = f.hook(remote, "pre-receive", 'touch "$PWD/rejected"; exit 1');
    const offline = f.shim(
      'if [ "$1" = ls-remote ] && [ -e "' +
        remote +
        '/rejected" ]; then exit 1; fi',
    );
    const failed = caller.failedPush(next, side, "unknown", offline);
    expect(failed[side + "Readback"].outcome).toBe("unknown");
    expect(JSON.parse(readFileSync(f.receipt, "utf8"))[side].state).toBe(
      "rejected",
    );
    renameSync(hook, hook + ".off");
    f.git(f.source, "fetch", "upstream");
    expect(f.git(f.source, "rev-parse", tracked)).toBe(
      remote === f.s ? f.guardBase : f.sourceCommit,
    );
    const saved = f.snapshot();
    const replay = caller.run(preview.executeCommand, false);
    expect(replay.resumeArgs).toEqual(failed.resumeArgs);
    expect(replay.resumeArgs).toContain(f.guardBase);
    expect(replay.resumeArgs).toContain(f.source);
    expect(replay.resumeArgs).toContain(f.kit);
    expect(f.snapshot()).toEqual(saved);
    next = replay.resumeArgs;
    const repo = remote === f.s ? f.source : f.kit;
    const ref = "refs/tags/" + tag;
    const id = f.git(repo, "rev-parse", ref);
    f.git(repo, "update-ref", "-d", ref, id);
    const missing = f.snapshot();
    expect(f.run(next, false).error).toContain("refs changed");
    expect(f.snapshot()).toEqual(missing);
    f.git(repo, "update-ref", ref, id);
  }
  const done = caller.run(next, true);
  expect(caller.snapshot()).toEqual(untouched);
  expect(next).toContain(done.opId);
  expect(f.git(f.kit, "status", "--porcelain")).toBe("");
  const dn = join(f.kit, "skills/devnorm/bin/dn");
  expect(f.run([dn, "--version"], true).version).toBe(version);
  f.git(f.source, "remote", "add", "split", f.k);
  f.git(f.source, "remote", "set-url", "--push", "split", f.s);
  const gate = [dn, "gate", "push", "--remote", "split"];
  expect(f.run(gate, true).readback).toBe("not_requested");
  for (const ref of [
    "refs/heads/main",
    "refs/tags/" + tag,
    "refs/tags/" + tag + "^{}",
  ]) {
    const id = f.git(f.s, "rev-parse", ref);
    const wrong = f.git(f.k, "rev-parse", ref);
    const pair = ["--readback-ref", ref, "--expected-sha", id];
    for (const half of [pair.slice(0, 2), pair.slice(2)])
      expect(f.run([...gate, ...half], false).fail.join()).toMatch(/pair/);
    expect(f.run([...gate, ...pair], true).actualSha).toBe(id);
    expect(f.run([...gate, ...pair.with(-1, wrong)], false).readback).toBe(
      "mismatch",
    );
  }

  const verify = ["bun", "run", "verify-kit", tag, "--kit", f.kit];
  const readme = f.git(f.kit, "rev-parse", "HEAD:README.md");
  for (const mode of ["100755", "120000", "160000", "100644"]) {
    const object = mode === "160000" ? done.kitCommit : readme;
    f.git(
      f.kit,
      "update-index",
      "--cacheinfo",
      mode + "," + object + ",README.md",
    );
    const tree = f.git(f.kit, "write-tree");
    const commit = f.git(f.kit, "commit-tree", tree, "-m", "mode " + mode);
    f.git(f.kit, "tag", "-fa", tag, commit, "-m", "mode " + mode);
    const projection = f.run(verify, mode === "100644");
    expect(projection.actualKitTree).toBe(tree);
    expect(projection.expectedKitTree).toBe(done.kitTree);
    expect(projection.ok).toBe(tree === done.kitTree);
  }
}, 90000);

test("release properties: versioned projections verify across checkout upgrades and local mode remains local", async () => {
  const f = await fixture(undefined, "historical"),
    caller = await fixture();
  const other = caller.snapshot();
  const remotes = () => [f.refs(f.s), f.refs(f.k)];
  const before = remotes();
  const dn = join(f.kit, "skills/devnorm/bin/dn");
  const manifest = () =>
    JSON.parse(readFileSync(join(f.kit, "release.json"), "utf8"));
  for (const old of ["1.0.0", "1.4.0", "1.4.1"]) {
    const outDir = join(f.root, old);
    const oldTag = "v" + old;
    const compiled = await buildKit(f.source, {
      version: old,
      sourceCommit: f.mid,
      sourceTree: f.tree,
      projectionFormat: old === "1.4.1" ? "v2" : "v1",
      outDir,
      dirty: false,
    });
    cpSync(outDir, f.kit, { recursive: true });
    f.git(f.kit, "add", ".");
    f.git(f.kit, "commit", "-m", oldTag);
    f.git(f.kit, "tag", "-a", oldTag, "-m", oldTag);
    f.git(f.source, "tag", "-a", oldTag, f.mid, "-m", oldTag);
    expect(f.run([dn, "--version"], true).version).toBe(old);
    expect(manifest().version).toBe(old);
    expect(manifest().buildHash).toBe(compiled.buildHash);
    const verified = f.run(
      ["bun", "run", "verify-kit", oldTag, "--kit", f.kit],
      true,
    );
    expect(verified.expectedKitTree).toBe(
      f.git(f.kit, "rev-parse", "HEAD^{tree}"),
    );
  }
  const args = [...f.args, "--local", "--dry-run"];
  const restricted = args.filter((arg) => arg !== "--allow-local-verify");
  expect(f.run(restricted, false).error).toContain("--allow-local-verify");
  const implicit = f.run(args, true);
  expect(f.run(restricted, true, { CI: "1" }).buildHash).toBe(
    implicit.buildHash,
  );
  const explicit = caller.run(
    [...args.with(5, f.kit), "--source", f.source],
    true,
  );
  expect(explicit.planHash).toBe(implicit.planHash);
  expect(caller.run(implicit.retryCommand, true).executeMode).toBe("local");
  const original = f.snapshot();
  for (const [repo, file] of [
    [f.kit, "README.md"],
    [f.source, "kit/templates/README.md.tmpl"],
    [f.source, ""],
  ] as const) {
    const target = join(repo, file);
    const change = file
      ? `echo note >> "${target}"`
      : `"${gitBin}" update-ref refs/heads/main ${f.mid}`;
    const race = f.shim(`if [ "$1" = archive ]; then
      "${gitBin}" "$@"
      ${change}
      exit 0
    fi`);
    const stopped = caller.run(explicit.executeArgs, false, race);
    expect(stopped.error).toMatch(
      file ? /working tree is dirty/ : /source refs changed/,
    );
    if (file) {
      expect(readFileSync(target, "utf8")).toEndWith("note\n");
      f.git(repo, "restore", "--", file);
    } else {
      expect(f.git(repo, "rev-parse", "main")).toBe(f.mid);
      f.git(repo, "update-ref", "refs/heads/main", f.sourceCommit, f.mid);
    }
    expect(f.snapshot().refs).toEqual(original.refs);
    expect(f.snapshot().files).toEqual(original.files);
  }
  const done = caller.run(explicit.executeCommand, true);
  expect(done.mode).toBe("local");
  expect(f.git(f.kit, "status", "--porcelain")).toBe("");
  expect(f.run([dn, "--version"], true).version).toBe(version);
  expect(manifest().buildHash).toBe(done.buildHash);
  expect(manifest().sourceCommit).toBe(f.sourceCommit);
  const signed = f.run([...args, "--sign"], false);
  expect(signed.error).toMatch(/failed signature verification/);
  expect(remotes()).toEqual(before);
  expect(caller.snapshot()).toEqual(other);
}, 90000);

test("required release reviews cannot be omitted or disabled by deleting the policy", async () => {
  for (const mode of ["missing", "removed"] as const) {
    const f = await fixture(undefined, mode);
    const before = f.snapshot();
    expect(f.run([...f.args, "--dry-run"], false).error).toContain(
      "Missing or stale releaseReview",
    );
    expect(f.snapshot()).toEqual(before);
  }
}, 30000);

test("releaseReview requires every named task against the push baseline, including after preview", async () => {
  const f = await fixture(["A", "B"]);
  const state = { DEVNORM_STATE_DIR: join(f.root, "ledger") };
  const dn = (...args: string[]) =>
    f.run(["bun", "--no-install", "src/dn/cli.ts", ...args], true, state);
  const preview = (ok = false) => f.run([...f.args, "--dry-run"], ok, state);
  const before = f.snapshot();
  expect(preview().error).toContain("no ledger");
  function prepare(task: string) {
    dn(
      "route",
      "--task",
      "release",
      "--core-product",
      "--task-id",
      task,
      "--plan-file",
      "CHANGELOG.md",
    );
    dn(
      "review",
      "prior",
      "--task",
      task,
      "--author",
      "writer",
      "--reviewer",
      "designer",
      "--plan-file",
      "CHANGELOG.md",
      "--verdict",
      "PASS",
    );
    return dn("candidate", "pin", "--task", task, "--author", "writer")
      .candidateId;
  }
  function review(cid: string, base: string) {
    const r = dn(
      "review",
      "open",
      "--base",
      base,
      "--candidate",
      cid,
      "--reviewer",
      "independent",
    );
    dn(
      "review",
      "sign",
      "--review",
      r.reviewId,
      "--reviewer",
      "independent",
      "--verdict",
      "PASS",
    );
  }
  review(prepare("A"), f.guardBase);
  expect(preview().error).toContain("required-formal-task-unavailable:B");
  const b = prepare("B");
  review(b, f.mid);
  expect(preview().error).toContain("review-base-mismatch:B");
  review(b, f.guardBase);
  const plan = preview(true);
  expect(
    f.run(plan.executeArgs, false, {
      DEVNORM_STATE_DIR: join(f.root, "missing"),
    }).error,
  ).toContain("no ledger");
  expect(f.snapshot()).toEqual(before);
  expect(f.run(plan.executeArgs, true, state).ok).toBe(true);
  expect(f.git(f.s, "rev-parse", "main")).toBe(f.sourceCommit);
  expect(f.git(f.k, "rev-parse", tag + "^{}")).toBe(
    f.git(f.k, "rev-parse", "main"),
  );
}, 30000);
