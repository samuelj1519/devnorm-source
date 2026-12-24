import { expect, test } from "bun:test";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fixtureRuntime } from "./fixture-process.ts";
import { fixture, tag } from "./release-intent-fixture.ts";

test("a confirmed rejection remains recoverable after a disconnected first readback", async () => {
  const f = await fixture();
  const hook = f.hook(f.s, "pre-receive", 'touch "$PWD/rejected"; exit 1');
  const disconnect = f.shim(
    'if [ "$1" = ls-remote ] && [ -e "' + f.s + '/rejected" ]; then exit 1; fi',
  );
  const first = f.failedPush(f.args, "source", "unknown", disconnect);
  expect(first.sourceReadback.outcome).toBe("unknown");
  expect(f.refs(f.s)).toBe("refs/heads/main " + f.guardBase);
  expect(f.refs(f.k)).toBe("");
  renameSync(hook, hook + ".disabled");
  expect(f.run(first.resumeArgs, true).opId).toBe(first.opId);
}, 60000);

test("a remote attempt pins local refs through recovery and terminal readback", async () => {
  const f = await fixture();
  const hook = f.hook(f.k, "pre-receive", "exit 1");
  const partial = f.failedPush(f.args, "kit", "rejected");
  expect(partial.sourceReadback.outcome).toBe("confirmed");
  renameSync(hook, hook + ".disabled");
  const ref = "refs/tags/" + tag;
  const expected = f.git(f.source, "rev-parse", ref);
  f.git(f.source, "update-ref", "-d", ref, expected);
  const before = f.snapshot();
  expect(f.run(partial.resumeArgs, false).error).toContain("refs changed");
  expect(f.snapshot()).toEqual(before);
  f.git(f.source, "update-ref", ref, expected);
  expect(f.run(partial.resumeArgs, true).opId).toBe(partial.opId);
}, 60000);

test("replaying an approved plan recovers lost instructions without sending again", async () => {
  const f = await fixture();
  const hook = f.hook(f.k, "pre-receive", "exit 1");
  const preview = f.run([...f.args, "--dry-run"], true);
  const started = f.failedPush(preview.executeArgs, "kit", "rejected");
  renameSync(hook, hook + ".disabled");
  const saved = f.snapshot();
  const recovery = f.run(preview.executeCommand, false);
  expect(recovery.nextAction).toBe("resume");
  expect(recovery.resumeArgs).toEqual(started.resumeArgs);
  expect(f.snapshot()).toEqual(saved);
  expect(f.run(recovery.resumeArgs, true).opId).toBe(started.opId);
}, 90000);

test("release properties: invalid options and ambiguous repositories never enter execution", async () => {
  const f = await fixture();
  const before = f.snapshot();
  for (const arg of [
    "--help",
    "-h",
    "--dryrun",
    "--dry-run=true",
    "--kit",
    "--source",
    "--guard-base",
    "--kit-remote",
    "--source-remote",
  ]) {
    const help = arg === "--help" || arg === "-h";
    const inputs =
      help || arg.startsWith("--dry") ? [[arg]] : [[arg, ""], [arg + "=   "]];
    for (const suffix of inputs) {
      const cmd = [
        "bun",
        "--no-install",
        "scripts/kit/cli.ts",
        "release",
        tag,
        ...suffix,
      ];
      const r = Bun.spawnSync(cmd, {
        cwd: f.source,
        env: {
          ...fixtureRuntime,
          PATH: process.env.PATH,
          HOME: f.root,
          GIT_ALLOW_PROTOCOL: "file",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        },
      });
      expect(r.exitCode, cmd.join(" ")).toBe(help ? 0 : 2);
      expect((help ? r.stdout : r.stderr).toString()).toMatch(
        help
          ? /Usage:.*release/
          : /unknown-flag|empty-flag-value|unexpected-value/,
      );
    }
  }
  expect(f.snapshot()).toEqual(before);
  for (const kit of [f.source, join(f.source, "kit"), join(f.source, ".git")]) {
    const args = f.args.with(5, kit);
    expect(f.run(args, false).error).toMatch(/same Git repository/);
    expect(f.snapshot()).toEqual(before);
  }
  for (const remote of ["upstream", "delivery"]) {
    const args = f.args.with(f.args.indexOf(remote), "absent");
    expect(f.run([...args, "--dry-run"], false).error).toContain(
      "preflight failed",
    );
    expect(f.snapshot()).toEqual(before);
  }
  for (const repo of [f.s, f.k]) {
    const subdir = join(repo, "ordinary", "child");
    mkdirSync(subdir, { recursive: true });
    const source = repo === f.s,
      dir = source ? f.source : f.kit,
      name = source ? "upstream" : "delivery";
    f.git(dir, "remote", "set-url", name, subdir);
    const failed = f.run([...f.args, "--dry-run"], false);
    expect(failed.stage).toBe(source ? "source" : "kit");
    expect(failed.error).toBe("remote-read-failed");
    f.git(dir, "remote", "set-url", name, repo);
    expect(failed.retryArgs).toContain("--dry-run");
    expect(failed.retryArgs).toContain(f.guardBase);
    expect(f.run(failed.retryCommand, true).executeMode).toBe("push");
    expect(f.snapshot()).toEqual(before);
  }

  const tree = f.git(f.kit, "write-tree");
  const old = f.git(f.kit, "commit-tree", tree, "-m", "business");
  const ref = "refs/tags/" + tag;
  for (const name of ["refs/heads/master", "refs/heads/topic/业务", ref]) {
    f.git(f.source, "push", f.k, f.guardBase + ":" + name);
    const saved = f.snapshot();
    const failed = f.run([...f.args, "--dry-run"], false);
    expect(failed.stage).toBe("kit");
    expect(failed.error).toBe(
      name === ref ? "remote-tag-conflict" : "remote-non-kit-refs-present",
    );
    expect(f.snapshot()).toEqual(saved);
    f.git(f.k, "update-ref", "-d", name, f.guardBase);
  }
  for (const annotated of [true, false]) {
    f.git(f.kit, "tag", ...(annotated ? ["-a", "-m", "old"] : []), tag, old);
    const saved = f.snapshot();
    const failed = f.run(
      [...f.args, "--local", "--allow-non-kit-target", "--dry-run"],
      false,
    );
    expect(failed.error).toMatch(
      annotated ? /conflicting commit/ : /lightweight tag/,
    );
    expect(f.snapshot()).toEqual(saved);
    f.git(f.kit, "tag", "-d", tag);
  }
}, 60000);
