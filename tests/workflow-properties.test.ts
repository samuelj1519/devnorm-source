import { afterEach, expect, test } from "bun:test";
import {
  cpSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runVerify, selectAffectedTests } from "../src/kit/verify.ts";
import { gateCommit, gateIntegrate, gatePush } from "../src/dn/gates.ts";
import { evaluateRoute, evaluateRouteStrict } from "../src/dn/route.ts";
import { runGitTestGuard } from "../src/guard/test-guard.ts";
import { gitOrThrow } from "../src/shared/git.ts";
import { sha256Bytes } from "../src/shared/hash.ts";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const flags = [false, true];
const config = ".devnorm/config.json";
function repo(full = "true") {
  const root = mkdtempSync(join(tmpdir(), "dn-flow-"));
  roots.push(root);
  const cwd = join(root, "工作 区"),
    stateDir = join(root, "state");
  const ctx = { cwd, stateDir };
  const env = {
    ...process.env,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    DEVNORM_STATE_DIR: stateDir,
    TMPDIR: root,
  };
  const git = (...args: string[]) => gitOrThrow(args, { cwd, env }).trim();
  const put = (name: string, value: string, mode?: number) =>
    writeFileSync(join(cwd, name), value, { mode });
  function save(message: string) {
    git("add", ".");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  }
  const policy = (cmd: string, targets = ["main"]) =>
    put(
      config,
      JSON.stringify({
        fullCmd: [cmd],
        quickCmd: ["true"],
        targetBranches: targets,
      }),
    );
  mkdirSync(join(cwd, ".devnorm"), { recursive: true });
  git("init", "-qb", "main");
  git("config", "user.name", "Dev");
  git("config", "user.email", "a@example.invalid");
  policy(full);
  const base = save("base");
  git("tag", "-am", "base", "start");
  function cli(args: string[], input = "") {
    const p = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        join(import.meta.dir, "../src/dn/cli.ts"),
        ...args,
      ],
      { cwd, env, stdin: Buffer.from(input) },
    );
    if (p.exitCode) throw new Error(p.stderr.toString() + p.stdout.toString());
    return JSON.parse(p.stdout.toString());
  }
  const push = (sha: string, ref = "HEAD", old = base) =>
    gatePush({
      ...ctx,
      prePush: true,
      prePushStdin: `${ref} ${sha} refs/heads/main ${old}\n`,
    });
  const integrate = (target = base) => gateIntegrate({ ...ctx, base: target });
  const hooks = ["pre-commit", "pre-push"].map((k) => ".git/hooks/" + k);
  for (const name of hooks)
    put(name, "#!/bin/sh\n# devnorm-managed-hook\nexit 0\n", 0o755);
  return {
    root,
    env,
    ctx,
    git,
    put,
    save,
    policy,
    base,
    cli,
    push,
    integrate,
    hooks,
  };
}

test("route is invariant under Git display settings and requires explicit facts", () => {
  const { ctx, git, put } = repo();
  const sub = join(ctx.cwd, ".devnorm");
  const safe = {
    known: true,
    reversible: true,
    bounded: true,
    contractChange: false,
    coreProduct: false,
    guaranteeChange: false,
  };
  for (const key of Object.keys(safe)) {
    const input = { ...safe, [key]: undefined, cwd: ctx.cwd, task: "checkout" };
    expect(evaluateRouteStrict(input)).toMatchObject({
      ok: false,
      error: "incomplete-route-facts",
    });
  }
  mkdirSync(join(ctx.cwd, "spec"));
  for (const sensitive of flags) {
    const task = sensitive ? "改规则" : "改说明";
    expect(evaluateRouteStrict({ cwd: ctx.cwd, task })).toMatchObject({
      ok: false,
      error: "incomplete-route-facts",
    });
    put(sensitive ? "spec/规则.lean" : "说明.md", task);
    git("add", ".");
    for (const quote of flags)
      for (const relative of flags) {
        git("config", "core.quotePath", String(quote));
        git("config", "diff.relative", String(relative));
        for (const cwd of [ctx.cwd, sub]) {
          const input = { cwd, task, diffBase: "HEAD", direct: true };
          for (const v of [evaluateRouteStrict(input), evaluateRoute(input)])
            expect(v).toMatchObject({
              class: sensitive ? "formal" : "direct",
              prior_review: sensitive,
            });
        }
      }
  }
});

test("staged approvals depend only on the two indexed documents and the exact diff", () => {
  const { ctx, put, save, git } = repo();
  const file = "税.test.ts",
    before = "expect(1).toBe(1);\nexpect(2).toBe(2);\n",
    after = "expect(1).toBe(1);\n";
  put(file, before);
  save("test");
  put(file, after);
  const approval = JSON.stringify({
    schemaVersion: 1,
    entries: [
      {
        file,
        rule: "assertion-decrease",
        status: "approved",
        approver: "owner",
        approvedAt: "2026-12-12T00:00:00Z",
        reason: "redundant",
        diffSha256: sha256Bytes(before + "\0" + after),
        reviewRef: { path: "review.md", sha256: sha256Bytes("ok") },
      },
    ],
  });
  for (const allow of flags)
    for (const proof of flags) {
      put("allow.json", allow ? approval : '{"schemaVersion":1,"entries":[]}');
      put("review.md", proof ? "ok" : "other");
      git("add", ".");
      put("allow.json", allow ? "{}" : approval);
      put("review.md", proof ? "other" : "ok");
      for (const cwd of [ctx.cwd, join(ctx.cwd, ".devnorm")])
        for (const allowFile of ["allow.json", join(ctx.cwd, "allow.json")]) {
          const result = runGitTestGuard({ cwd, mode: "staged", allowFile });
          expect(result.ok).toBe(allow && proof);
          if (!result.ok)
            expect(result.violations.map((v) => v.rule)).toContain(
              "assertion-decrease",
            );
        }
    }
});

test("guard and commit select the same approval policy when HEAD and the index disagree", () => {
  const { ctx, put, git, save } = repo();
  const file = "pay.test.ts",
    before = 'test("pay",()=>expect(price).toBe(2))',
    after = before.replace("test(", "test.skip(");
  const cfg = (allowFile?: string) =>
    JSON.stringify({ quickCmd: ["true"], fullCmd: ["true"], allowFile });
  put(file, before);
  put(config, cfg("old.json"));
  save("head policy");
  const approved = JSON.stringify({
    schemaVersion: 1,
    entries: [
      {
        file,
        rule: "new-skip",
        status: "approved",
        approver: "owner",
        approvedAt: "2026-12-12T00:00:00Z",
        reason: "duplicate",
        diffSha256: sha256Bytes(before + "\0" + after),
        reviewRef: { path: "review.md", sha256: sha256Bytes("ok") },
      },
    ],
  });
  const guard = (...args: string[]) => {
    const p = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        join(import.meta.dir, "../src/dn/cli.ts"),
        "guard",
        "tests",
        ...args,
      ],
      { cwd: ctx.cwd },
    );
    const result = JSON.parse(p.stdout.toString());
    if (!result.ok) expect(result.violations[0].rule).toBe("new-skip");
    return result.ok;
  };
  for (const head of [true, false]) {
    if (!head) {
      git("restore", "--staged", "--worktree", file, config);
      put(config, cfg());
      git("commit", "-qm", "no approved list", "--", config);
    }
    for (const old of flags) {
      put(config, cfg("new.json"));
      put(file, after);
      put("review.md", "ok");
      put("old.json", old ? approved : '{"schemaVersion":1,"entries":[]}');
      put("new.json", old ? '{"schemaVersion":1,"entries":[]}' : approved);
      git("add", ".");
      put(config, cfg(old ? "new.json" : "old.json"));
      expect(guard()).toBe(head && old);
      expect(gateCommit(ctx).ok).toBe(head && old);
      expect(guard("--allow", old ? "old.json" : "new.json")).toBe(true);
    }
  }
}, 15000);

test("target policy survives staged and unstaged overrides and missing old objects", () => {
  for (const full of ["true", "false"]) {
    const { ctx, policy, git, base, push } = repo(full);
    const ok = full === "true";
    policy(ok ? "false" : "true", ["next"]);
    git("add", ".");
    const tree = git("write-tree");
    for (const drift of ["true", "false"]) {
      policy(drift);
      expect(gateCommit(ctx)).toMatchObject({
        ok,
        stagedTree: tree,
        checkKind: "fullCmd",
        quickExit: ok ? 0 : 1,
        policy: { source: "HEAD", base },
      });
    }
    git("commit", "-qm", "config");
    const sha = git("rev-parse", "HEAD");
    expect(push(sha).ok).toBe(ok);
    for (const ch of ["5", "a"]) {
      const old = ch.repeat(40);
      expect(push(sha, "HEAD", old).fail?.join()).toContain(
        "missing-remote-base-object:" + old,
      );
    }
    expect(push(sha, "HEAD", "0".repeat(40)).ok).toBe(true);
  }
}, 15000);

test("pre-push rejects the entire batch before starting a full check", () => {
  const { root, ctx, put, save, git } = repo();
  const calls = join(root, "launches");
  writeFileSync(calls, "");
  put(
    config,
    JSON.stringify({
      targetBranches: ["main", "stable"],
      fullCmd: [
        "sh",
        "-c",
        'cat result >> "$1"; test ! -e reject',
        "check",
        calls,
      ],
    }),
  );
  put("price.test.ts", "expect(1).toBe(1);\n");
  const base = save("policy");
  git("switch", "-qc", "feat");
  put("result", "A");
  const good = save("first");
  put("price.test.ts", "");
  const weak = save("lost assertion");
  const batch = (main: string, stable: string) =>
    gatePush({
      ...ctx,
      prePush: true,
      prePushStdin: `HEAD ${main} refs/heads/main ${base}\nHEAD ${stable} refs/heads/stable ${base}\n`,
    });
  for (const [first, second] of [
    [good, weak],
    [weak, good],
  ] as const) {
    const rejected = batch(first, second);
    expect(rejected.ok).toBe(false);
    expect(rejected.fail?.join()).toContain("test-guard(assertion-decrease)");
    expect(readFileSync(calls, "utf8")).toBe("");
    expect(rejected.fullChecks).toEqual(
      ["main", "stable"].map((branch) =>
        expect.objectContaining({
          ref: "refs/heads/" + branch,
          status: "not_run",
          reason: "preflight-failed",
        }),
      ),
    );
  }
  put("price.test.ts", "expect(1).toBe(1);\n");
  put("result", "B");
  const repaired = save("restored");
  put("reject", "");
  const fail = save("defect");
  expect(batch(good, repaired).ok).toBe(true);
  expect(batch(good, repaired).ok).toBe(true);
  expect(readFileSync(calls, "utf8")).toBe("ABAB");
  const failed = batch(good, fail);
  expect(failed.ok).toBe(false);
  expect(failed.fail?.join()).toContain(
    "target-push-fullCmd-failed(refs/heads/stable)",
  );
  expect(readFileSync(calls, "utf8")).toBe("ABABAB");
  const stopped = batch(fail, good);
  expect(stopped.ok).toBe(false);
  expect(stopped.fullChecks).toMatchObject([
    { ref: "refs/heads/main", status: "executed", exit: 1 },
    {
      ref: "refs/heads/stable",
      status: "not_run",
      reason: "full-check-failed",
      exit: null,
    },
  ]);
  expect(readFileSync(calls, "utf8")).toBe("ABABABB");
}, 15000);

test("verification cache binds clean Git state and resolved target on each invocation", async () => {
  const {
    ctx: { cwd },
    put,
    git,
    save,
  } = repo();
  const source = join(import.meta.dir, "..");
  for (const file of [
    "package.json",
    "tsconfig.json",
    ".bun-version",
    "bun.lock",
    "spec",
    "kit",
    "vendor",
    "delivery/licenses",
    "standard",
    "templates",
    "docs",
    "verification",
    "evals",
    "LICENSE",
    "README.md",
    "EXAMPLES.md",
    "AGENTS.md",
    "CODE_OF_CONDUCT.md",
    "SUPPORT.md",
    "SECURITY.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "THIRD_PARTY_NOTICES.md",
    "scripts",
    "src",
  ])
    cpSync(join(source, file), join(cwd, file), {
      recursive: true,
      filter: (p) => !p.endsWith("/.lake"),
    });
  symlinkSync(join(source, "node_modules"), join(cwd, "node_modules"));
  put(".gitignore", "/node_modules/\n/.cache/\n");
  mkdirSync(join(cwd, "tests"));
  const smoke =
    'import { expect, test } from "bun:test";\n\ntest("ok", () => {\n  expect(1).toBe(1);\n});\n';
  put("tests/smoke.test.ts", smoke);
  const probe = "src/probe.ts",
    original = "export const n: number = 1;\n";
  put(probe, original);
  const head = save("source");
  const guardBase = "target";
  git("branch", guardBase);
  const verify = () => runVerify(cwd, { guardBase });
  const initial = await verify();
  expect(initial.steps.filter((s) => !s.ok)).toEqual([]);
  expect(initial).toMatchObject({
    cached: false,
    cleanWorkingTree: true,
    guardBase: head,
  });
  expect((await verify()).cached).toBe(true);
  const cache = () => readdirSync(join(cwd, ".cache", "verify")).sort();
  for (const staged of flags) {
    if (staged) {
      put(probe, 'export const n: number = "broken";\n');
      git("add", probe);
    }
    put(probe, "export const n: number = 2;\n");
    expect(await verify()).toMatchObject({
      cached: false,
      ok: true,
      cleanWorkingTree: false,
      tree: git("write-tree"),
    });
    expect(cache()).toEqual([initial.key + ".json"]);
  }
  put(probe, original);
  git("add", probe);
  for (const addsTest of flags) {
    git("switch", guardBase);
    put(
      addsTest ? "tests/extra.test.ts" : "notes.md",
      addsTest ? smoke : "note",
    );
    const moved = save("advance");
    git("switch", "main");
    const check = await verify();
    expect(check).toMatchObject({
      guardBase: moved,
      sourceCommit: head,
      cached: false,
      ok: !addsTest,
    });
    expect(check.key).not.toBe(initial.key);
    expect(cache().includes(check.key + ".json")).toBe(!addsTest);
    if (addsTest)
      expect(
        check.steps.find((s) => s.id === "check:test-guard")?.detail,
      ).toContain("delete-or-rename:tests/extra.test.ts");
  }
}, 60000);

test("renaming a path retains source and destination policy without double counting files", () => {
  for (const [from, to, sensitive] of [
    ["spec", "docs", true],
    ["docs", "standard", true],
    ["docs", "other", false],
  ] as const) {
    const { ctx, git, put, save } = repo();
    for (const dir of [from, to]) mkdirSync(join(ctx.cwd, dir));
    const name = "价\n格.lean";
    put(from + "/" + name, "definition");
    save("source");
    git("mv", from + "/" + name, to + "/" + name);
    for (const detect of ["true", "false", "copies"]) {
      git("config", "diff.renames", detect);
      git("config", "diff.relative", "true");
      const input = {
        cwd: join(ctx.cwd, ".devnorm"),
        task: "Move definition",
        diffBase: "HEAD",
        direct: true,
      };
      for (const route of [evaluateRoute(input), evaluateRouteStrict(input)])
        expect(route).toMatchObject({
          class: sensitive ? "formal" : "direct",
          prior_review: sensitive,
        });
    }
  }
  const { ctx, git, put, save } = repo();
  for (let i = 0; i < 13; i++) put("old-" + i + ".md", String(i));
  save("docs");
  for (let i = 0; i < 13; i++) {
    git("mv", "old-" + i + ".md", "new-" + i + ".md");
    if (i < 11) continue;
    for (const detect of flags) {
      git("config", "diff.renames", String(detect));
      expect(
        evaluateRouteStrict({
          ...ctx,
          task: "rename",
          direct: true,
          diffBase: "HEAD",
        }),
      ).toMatchObject({
        class: i === 11 ? "direct" : "formal",
        signals: i === 11 ? [] : ["large-diff:13-files"],
      });
    }
  }
}, 15000);

test("affected checks include the origin of moved code and never target vanished tests", () => {
  const { ctx, git, put, save } = repo();
  for (const dir of ["tests", "docs", "src/guard"])
    mkdirSync(join(ctx.cwd, dir), { recursive: true });
  put("tests/moved.test.ts", "test('a',()=>{})");
  put("tests/kept.test.ts", "test('b',()=>{})");
  put("src/guard/check.ts", "export const testFile=1");
  save("original");
  git("mv", "src/guard/check.ts", "docs/check.ts");
  put("tests/moved.test.ts", "test('a',()=>{});\n");
  for (const detect of ["true", "false", "copies"]) {
    git("config", "diff.renames", detect);
    expect(selectAffectedTests(ctx.cwd, "HEAD")).toContain(
      "./tests/guard-semantic.test.ts",
    );
  }
  git("mv", "tests/moved.test.ts", "docs/example.txt");
  for (const detect of ["true", "false", "copies"]) {
    git("config", "diff.renames", detect);
    expect(selectAffectedTests(ctx.cwd, "HEAD")).toEqual([
      "./tests/kept.test.ts",
    ]);
  }
});

test("an entry-only edit selects the compiled Kit task continuity regression", () => {
  const { ctx, put, save } = repo();
  mkdirSync(join(ctx.cwd, "kit/router"), { recursive: true });
  put("kit/router/SKILL.md", "Register --task-id");
  save("registered");
  put("kit/router/SKILL.md", "Register");
  expect(selectAffectedTests(ctx.cwd, "HEAD")).toContain(
    "./tests/kit-build-release.test.ts",
  );
});

test("commit checks expose discovery and never run the project on pending or failed guard", () => {
  const { ctx, root, git, put, save } = repo();
  const marker = join(root, "launched");
  const original = 'test("tax",()=>expect(tax).toBe(2))';
  put(config, JSON.stringify({ commitCmd: ["touch", marker] }));
  put("tax.test.ts", original);
  save("project check");
  put("tax.e2e.ts", original);
  put("vitest.config.ts", "");
  for (const [change, verdict] of [
    [original + "; {", "pending"],
    [original.replace("test(", "test.skip(") + "; {", "fail"],
    [original, "pass"],
  ] as const) {
    put("tax.test.ts", change);
    git("add", ".");
    const result = gateCommit(ctx);
    const passed = verdict === "pass";
    expect(result).toMatchObject({
      ok: passed,
      checkStatus: passed ? "passed" : "not_run",
      quickExit: passed ? 0 : null,
      guard: {
        verdict,
        mode: "staged",
        base: "HEAD",
        discovery: {
          unguarded: ["tax.e2e.ts"],
          runnerConfigs: ["vitest.config.ts"],
        },
      },
    });
    expect(readdirSync(root).includes("launched")).toBe(passed);
    if (!passed) expect(result.fail.join()).toContain("pending");
    if (verdict === "fail") expect(result.fail.join()).toContain("new-skip");
  }
}, 15000);

test("commit distinguishes missing, unstarted, interrupted and failed checks", () => {
  const {
    ctx: { cwd },
    env,
    put,
    save,
    git,
    root,
  } = repo();
  const gate = (path = process.env.PATH) => {
    const run = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        join(import.meta.dir, "../src/dn/cli.ts"),
        "gate",
        "commit",
      ],
      { cwd, env: { ...env, PATH: path } },
    );
    const receipt = JSON.parse(run.stdout.toString());
    expect(run.exitCode).toBe(receipt.ok ? 0 : 1);
    return receipt;
  };
  put(config, "{}");
  save("no check");
  expect(gate()).toMatchObject({
    ok: true,
    checkStatus: "not_run",
    quickExit: null,
    guard: { verdict: "pass" },
  });
  put(config, "{");
  expect(gate()).toMatchObject({
    ok: false,
    checkStatus: "not_run",
    guard: { verdict: "not_run" },
  });
  const secret = "privateApprovalMarker";
  put(config, secret);
  expect(gate().error).toBe("commit-input: invalid JSON");
  const allowFile = join(root, secret);
  put(
    config,
    JSON.stringify({ allowFile, commitCmd: ["touch", join(root, "ran")] }),
  );
  save("external approval");
  for (const [raw, error] of [
    [secret, "invalid JSON"],
    ["{}", "invalid schema"],
  ] as const) {
    writeFileSync(allowFile, raw);
    const result = gate();
    expect(result).toMatchObject({
      ok: false,
      guard: { verdict: "error" },
      checkStatus: "not_run",
      quickExit: null,
      fail: ["test-guard: " + error],
    });
    expect(JSON.stringify(result)).not.toContain(secret);
  }
  mkdirSync(allowFile + "-dir");
  put(config, JSON.stringify({ allowFile: allowFile + "-dir" }));
  save("unreadable approval");
  expect(gate().fail).toEqual(["test-guard: file unavailable"]);
  expect(readdirSync(root)).not.toContain("ran");
  put(config, JSON.stringify({ commitCmd: ["false"] }));
  save("failing check");
  put("tax.e2e.ts", "");
  git("add", ".");
  writeFileSync(join(root, "tar"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
  const isolated = gate(root + ":" + process.env.PATH);
  expect(isolated).toMatchObject({
    ok: false,
    checkStatus: "not_run",
    quickExit: null,
    guard: { verdict: "pass", discovery: { unguarded: ["tax.e2e.ts"] } },
  });
  expect(isolated.fail.join()).toContain("tar extract failed");
  expect(gate()).toMatchObject({
    ok: false,
    checkStatus: "failed",
    quickExit: 1,
  });
  put(config, JSON.stringify({ commitCmd: ["./no-such-check"] }));
  save("missing executable");
  expect(gate()).toMatchObject({
    ok: false,
    checkStatus: "not_run",
    quickExit: null,
  });
  put(config, JSON.stringify({ commitCmd: ["sh", "-c", "kill -TERM $$"] }));
  save("interrupted check");
  expect(gate()).toMatchObject({ ok: false, checkStatus: "interrupted" });
}, 15000);

test("mixed edits keep reduced tree and Kit checks without narrowing the full fallback", () => {
  const { ctx, put, save } = repo();
  const evalCli = "scripts/eval/cli.ts";
  const tree = "./tests/delivery-properties.test.ts";
  const kit = "./tests/kit-build-release.test.ts";
  const evalKit = "./tests/eval-kit.test.ts";
  const other = "./tests/other.test.ts";
  const cases = [
    ["CHANGELOG.md", "all", tree, kit],
    ["SECURITY.md", "all", tree, kit],
    ["SUPPORT.md", "all", tree, kit, "./tests/documentation.test.ts"],
    ["CODE_OF_CONDUCT.md", "all", tree, kit, "./tests/documentation.test.ts"],
    [
      "kit/docs/workflow.md",
      "affected",
      tree,
      kit,
      "./tests/documentation.test.ts",
    ],
    ["LICENSE", "all", tree, kit],
    ["AGENTS.md", "all", tree],
    ["CONTRIBUTING.md", "all", tree],
    ["README.md", "all", tree],
    ["EXAMPLES.md", "all", tree],
    ["templates/adoption.md", "all", tree],
    ["templates/task.md", "all", tree],
    ["docs/architecture/direction.md", "all", tree],
    ["delivery/licenses/OWN-LICENSE", "all", kit],
    [
      "tests/kit-contract.ts",
      "all",
      kit,
      "./tests/kit-capabilities.test.ts",
      "./tests/release-properties.test.ts",
      "./tests/release-intent.test.ts",
      "./tests/release-intent-atomic.test.ts",
      "./tests/release-intent-recovery.test.ts",
      "./tests/release-intent-properties.test.ts",
      "./tests/delivery-properties.test.ts",
      "./tests/spec.test.ts",
      evalKit,
    ],
    ["standard/README.md", "affected", tree],
    ["kit/templates/README.md.tmpl", "affected", tree, kit],
    ["kit/cards/design.md", "affected", tree, kit],
    ["src/dn/cli.ts", "affected", kit],
    ["src/dn/route.ts", "affected", kit],
    ["src/dn/plan.ts", "affected", kit],
    ["src/dn/tasks.ts", "affected", tree, "./tests/task-delivery.test.ts"],
  ] as const;
  const all = [
    ...new Set([other, ...cases.flatMap(([, , ...checks]) => checks)]),
  ].sort();
  for (const file of [evalCli, ...all, ...cases.map(([name]) => name)]) {
    mkdirSync(join(ctx.cwd, file, ".."), { recursive: true });
    put(file, "before");
  }
  save("before");
  for (const [file, single, ...required] of cases) {
    put(file, "after");
    const selected = selectAffectedTests(ctx.cwd, "HEAD");
    if (single === "all") expect(selected, file).toEqual(all);
    else {
      for (const check of required) expect(selected, file).toContain(check);
      expect(selected, file).not.toContain(other);
    }
    put(evalCli, "after");
    const mixed = selectAffectedTests(ctx.cwd, "HEAD");
    expect(mixed, file).toContain(evalKit);
    for (const check of required) expect(mixed, file).toContain(check);
    expect(mixed, file).not.toContain(other);
    put(evalCli, "before");
    put(file, "before");
  }
});
