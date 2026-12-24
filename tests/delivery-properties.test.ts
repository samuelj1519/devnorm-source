import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getSpecIr } from "../src/spec/rules.ts";

const spec = getSpecIr();
import { initProjectHarness } from "../src/dn/init.ts";
import { buildKit } from "../src/kit/build.ts";
import { git, gitOrThrow } from "../src/shared/git.ts";
import { classifyTlcResult } from "../src/spec/sync.ts";

const root = join(import.meta.dir, "..");
function sandbox() {
  const cwd = mkdtempSync(join(tmpdir(), "dn-delivery-"));
  const stateDir = join(cwd, "state");
  const env = {
    ...process.env,
    HOME: cwd,
    TMPDIR: cwd,
    DEVNORM_STATE_DIR: stateDir,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
  };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["--no-install", ...args], {
      cwd,
      env,
      encoding: "utf8",
    });
  return {
    cwd,
    stateDir,
    env,
    run,
    [Symbol.dispose]: () => rmSync(cwd, { recursive: true, force: true }),
  };
}

test("TLC exceptions and timeouts dominate even a matching violation", () => {
  for (const protocol of spec.protocols)
    for (const expectedInvariant of protocol.invariants) {
      for (const status of [0, 12, 13, 255])
        for (const fault of ["", "ConfigFileException", "timeout"]) {
          const out = classifyTlcResult({
            mode: "mutation",
            expectedInvariant,
            status,
            signal: null,
            invariants: protocol.invariants,
            properties: protocol.properties,
            stderr: fault,
            stdout: "Invariant " + expectedInvariant + " is violated.",
            error:
              fault === "timeout"
                ? Object.assign(new Error(), { code: "ETIMEDOUT" })
                : undefined,
          });
          expect(out.ok).toBe(status === 12 && !fault);
          if (fault)
            expect(out.kind).toBe(
              fault === "timeout" ? "timeout" : "config_or_runtime_error",
            );
        }
    }
});

test("tree verification runs both ordinary and release tests and reports the failing case", () => {
  using box = sandbox();
  const { cwd, run } = box;
  for (const item of [
    "package.json",
    ".bun-version",
    "bun.lock",
    "THIRD_PARTY_NOTICES.md",
    "EXAMPLES.md",
    "README.md",
    "evals",
    "node_modules",
    "spec",
    "src",
    "kit",
    "delivery",
    "docs",
    "standard",
    "verification",
    "vendor",
    "templates",
    "LICENSE",
    "SECURITY.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "AGENTS.md",
  ])
    symlinkSync(join(root, item), join(cwd, item));
  for (const name of ["SUPPORT.md", "CODE_OF_CONDUCT.md"])
    copyFileSync(join(root, name), join(cwd, name));
  mkdirSync(join(cwd, "scripts/kit"), { recursive: true });
  symlinkSync(join(root, "scripts/eval"), join(cwd, "scripts/eval"));
  copyFileSync(
    join(root, "scripts/kit/cli.ts"),
    join(cwd, "scripts/kit/cli.ts"),
  );
  writeFileSync(
    join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { types: ["bun"], skipLibCheck: true },
      include: ["tests"],
    }),
  );
  mkdirSync(join(cwd, "tests"));
  const helper = "tests/kit-contract.ts";
  copyFileSync(join(root, helper), join(cwd, helper));
  const consumer = "tests/kit-capabilities.test.ts";
  copyFileSync(join(root, consumer), join(cwd, consumer));
  const manifest = join(root, "package.json");
  const original = readFileSync(manifest, "utf8");
  const archived = run(
    "test",
    "./" + consumer,
    "-t",
    "host templates express invocation policy",
  );
  expect(readFileSync(manifest, "utf8")).toBe(original);
  expect(archived.status, archived.stderr).toBe(0);
  expect(archived.stderr).toContain("1 pass");
  rmSync(join(cwd, consumer));
  Object.assign(box.env, { GIT_INDEX_FILE: ".git/index" });
  const names = ["kit-build-release", "ordinary"];
  for (const failing of [...names, null]) {
    for (const name of names)
      writeFileSync(
        join(cwd, "tests", name + ".test.ts"),
        'import {expect,test} from "bun:test";test("' +
          name +
          '",()=>{console.error("X".repeat(6000));expect(process.env.GIT_INDEX_FILE).toBeUndefined();expect(1).toBe(' +
          (name === failing ? 2 : 1) +
          ")});",
      );
    const child = run(
      "-e",
      'import {runCheckedStep} from "./src/shared/diagnostic.ts";console.log(JSON.stringify(runCheckedStep("isolated",[process.execPath,"--no-install","scripts/kit/cli.ts","verify","--tree-only","--skip-format"],process.cwd())))',
    );
    expect(child.status, child.stderr).toBe(0);
    const { exit, detail }: { exit: number; detail: string } = JSON.parse(
      child.stdout,
    );
    expect(exit, detail).toBe(failing ? 1 : 0);
    if (failing) {
      expect(detail).toContain("tests:tree exit=1");
      expect(detail).toContain("(fail) " + failing);
      expect(readFileSync(detail.split("\n")[0]!, "utf8")).toContain(
        "X".repeat(100),
      );
    }
  }
}, 30000);

test("upgrades keep unrelated settings and the pinned hook checks first and subsequent pushes", async () => {
  using box = sandbox();
  const cwd = join(box.cwd, "repo"),
    remote = join(box.cwd, "bare");
  const env = { ...box.env, PATH: box.cwd + ":" + process.env.PATH };
  mkdirSync(join(cwd, ".devnorm"), { recursive: true });
  const g = (...args: string[]) => gitOrThrow(args, { cwd, env }).trim();
  g("init", "-b", "main");
  g("config", "user.name", "Test");
  g("config", "user.email", "test@example.invalid");
  const policy = join(cwd, ".devnorm/config.json");
  const old = {
    quickCmd: ["true"],
    fullCmd: ["test", "-f", "verified"],
  };
  writeFileSync(policy, JSON.stringify(old));
  g("add", ".");
  g("commit", "-m", "old");
  g("clone", "--bare", ".", remote);
  g("switch", "-c", "feature");
  const dnBin = join(box.cwd, "kit/skills/devnorm/bin/dn");
  await buildKit(root, {
    version: "1.4.1",
    dirty: true,
    outDir: join(box.cwd, "kit"),
  });
  writeFileSync(join(box.cwd, "dn"), "process.exit(0)", { mode: 0o755 });
  const hook = join(cwd, ".git/hooks/pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  for (const patch of [
    { fixCmd: "echo fix" },
    { quickCmd: "echo quick" },
    { targetBranches: ["main", "stable"] },
  ]) {
    writeFileSync(policy, JSON.stringify(old));
    const result = initProjectHarness({
      cwd,
      dnBin,
      updateConfig: true,
      ...patch,
    });
    expect(result.skippedHooks?.map((h) => h.hook)).toEqual(["pre-commit"]);
    expect(readFileSync(hook, "utf8")).toBe("#!/bin/sh\nexit 0\n");
    expect(JSON.parse(readFileSync(policy, "utf8"))).toMatchObject({
      ...old,
      targetBranches: ["main"],
      ...Object.fromEntries(
        Object.entries(patch).map(([k, v]) => [
          k,
          typeof v === "string" ? v.split(" ") : v,
        ]),
      ),
    });
  }
  const push = () =>
    git(["push", "--atomic", remote, "HEAD:main"], { cwd, env });
  const observed = () => g("--git-dir=" + remote, "rev-parse", "main");
  for (const valid of [false, true, false, true]) {
    if (valid) writeFileSync(join(cwd, "verified"), "yes");
    else rmSync(join(cwd, "verified"), { force: true });
    g("add", ".");
    g("commit", "-m", "change");
    const before = observed();
    const result = push();
    if (!valid)
      expect(result.stderr + result.stdout).toContain(
        "target-push-fullCmd-failed",
      );
    expect(result.code, result.stderr).toBe(valid ? 0 : 1);
    expect(observed()).toBe(valid ? g("rev-parse", "HEAD") : before);
  }
}, 30000);
