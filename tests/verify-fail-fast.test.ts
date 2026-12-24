import { expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANDATORY_FULL_VERIFY_STEPS, runVerify } from "../src/kit/verify.ts";
import { getHeadCommit, gitOrThrow } from "../src/shared/git.ts";

const sourceRoot = join(import.meta.dir, "..");

function makeMinimalRepo() {
  const cwd = mkdtempSync(join(tmpdir(), "dn-verify-failfast-"));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
  const git = (...args: string[]) => gitOrThrow(args, { cwd, env }).trim();
  const put = (rel: string, content: string) => {
    const abs = join(cwd, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  };

  for (const file of [
    "package.json",
    "tsconfig.json",
    ".bun-version",
    "bun.lock",
    "spec.lock.json",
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
  ]) {
    cpSync(join(sourceRoot, file), join(cwd, file), {
      recursive: true,
      filter: (p) => !p.endsWith("/.lake"),
    });
  }
  symlinkSync(join(sourceRoot, "node_modules"), join(cwd, "node_modules"));
  put(".gitignore", "/node_modules/\n/.cache/\n/tests-ran.marker\n");

  const marker = join(cwd, "tests-ran.marker");
  put(
    "tests/smoke.test.ts",
    `import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";

test("ok", () => {
  writeFileSync("tests-ran.marker", "ran");
  expect(1).toBe(1);
});
`,
  );
  put(
    "tests/keep.test.ts",
    `import { expect, test } from "bun:test";

test("keep", () => {
  expect(2).toBe(2);
});
`,
  );
  put("src/probe.ts", "export const n: number = 1;\n");

  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "initial");

  return {
    cwd,
    marker,
    git,
    put,
    [Symbol.dispose]: () => rmSync(cwd, { recursive: true, force: true }),
  };
}

test("runVerify runs static checks in parallel and skips tests on static, guard, or tree-only failures", async () => {
  using repo = makeMinimalRepo();
  const clearMarker = () => {
    if (existsSync(repo.marker)) rmSync(repo.marker);
  };

  // 1. Static type + format failure stops before running tests (normal + treeOnly)
  repo.put("src/probe.ts", 'export const n:number="broken"\n');
  for (const opts of [{ noCache: true }, { treeOnly: true }] as const) {
    clearMarker();
    const res = await runVerify(repo.cwd, opts);
    expect(res.ok).toBe(false);
    expect(res.steps.find((s) => s.id === "typecheck")?.ok).toBe(false);
    expect(res.steps.find((s) => s.id === "format:check")?.ok).toBe(false);
    expect(
      res.steps.some((s) => s.id === "tests" || s.id === "tests:tree"),
    ).toBe(false);
    expect(existsSync(repo.marker)).toBe(false);
    expect(existsSync(join(repo.cwd, ".cache", "verify"))).toBe(false);
  }

  // 2. Guard failure stops before running tests and reports only check:test-guard
  repo.put("src/probe.ts", "export const n: number = 1;\n");
  repo.git("branch", "target");
  repo.git("switch", "-q", "target");
  repo.put(
    "tests/extra.test.ts",
    'import { expect, test } from "bun:test";\n\ntest("extra", () => {\n  expect(2).toBe(2);\n});\n',
  );
  repo.git("add", "tests/extra.test.ts");
  repo.git("commit", "-q", "-m", "target adds test");
  repo.git("switch", "-q", "main");

  clearMarker();
  const guardFail = await runVerify(repo.cwd, {
    guardBase: "target",
    noCache: true,
  });
  expect(guardFail.ok).toBe(false);
  expect(guardFail.steps.filter((s) => !s.ok).map((s) => s.id)).toEqual([
    "check:test-guard",
  ]);
  expect(existsSync(repo.marker)).toBe(false);

  // 3. Clean passing run still executes tests and satisfies all mandatory steps
  clearMarker();
  const pass = await runVerify(repo.cwd, {
    guardBase: "HEAD",
    noCache: true,
  });
  expect(pass.ok).toBe(true);
  expect(existsSync(repo.marker)).toBe(true);
  const stepIds = pass.steps.map((s) => s.id);
  for (const required of MANDATORY_FULL_VERIFY_STEPS) {
    expect(stepIds).toContain(required);
  }
}, 60_000);

test("default verification guards the committed delta from upstream, origin or the parent", async () => {
  using repoFixture = makeMinimalRepo();
  const cwd = repoFixture.cwd;
  const repo = (...args: string[]) => repoFixture.git(...args);
  const initial = getHeadCommit(cwd);
  const file = "tests/smoke.test.ts";
  repo("rm", file);
  repo("commit", "-q", "-m", "remove test");
  const removed = getHeadCommit(cwd);
  repo("commit", "-q", "--allow-empty", "-m", "same tree");
  repo("remote", "add", "origin", join(cwd, "..", "unused.git"));
  const origin = "refs/remotes/origin/main";
  repo("update-ref", origin, removed);
  repo("update-ref", "refs/remotes/origin/reviewed", initial);
  repo("branch", "--set-upstream-to=origin/reviewed");
  for (const from of ["upstream", "origin", "parent", "restored"]) {
    if (from === "origin") {
      repo("branch", "--unset-upstream");
      repo("update-ref", origin, initial);
    }
    if (from === "parent") {
      repo("update-ref", "-d", origin);
      repo("switch", "-q", "-c", "parent-case", removed);
    }
    if (from === "restored") {
      repo("restore", "--source", initial, "--staged", "--worktree", file);
      repo("commit", "-q", "-m", "restore test");
    }
    const result = await runVerify(cwd, { noCache: true });
    const guard = result.steps.find((s) => s.id === "check:test-guard")!;
    const restored = from === "restored";
    expect(result.guardBase, from).toBe(restored ? removed : initial);
    expect(guard.ok, from).toBe(restored);
    expect(
      result.steps.filter((step) => !step.ok).map((step) => step.id),
      from,
    ).toEqual(restored ? [] : ["check:test-guard"]);
    if (!restored)
      expect(guard.detail, from).toContain("delete-or-rename:" + file);
  }
}, 90_000);
