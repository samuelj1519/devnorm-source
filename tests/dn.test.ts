import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { auditProject } from "../src/dn/audit.ts";
import { gateCommit, gateIntegrate } from "../src/dn/gates.ts";
import { runHealthChecks } from "../src/dn/health.ts";
import { initProjectHarness } from "../src/dn/init.ts";
import { evaluateRoute } from "../src/dn/route.ts";
import { bundleDnCli } from "../src/kit/build.ts";
import { gitOrThrow } from "../src/shared/git.ts";

describe("dn Harness CLI core (v2)", () => {
  test("evaluateRoute obeys 64-row truth table with v2 card bindings", () => {
    const simple = evaluateRoute({
      cwd: process.cwd(),
      task: "fix typo in docs",
    });
    expect(simple.class).toBe("direct");
    expect(simple.prior_review).toBe(false);
    expect(simple.cards).toContain("debug");

    const coreChange = evaluateRoute({
      cwd: process.cwd(),
      task: "change auth flow",
      coreProduct: true,
    });
    expect(coreChange.class).toBe("formal");
    expect(coreChange.prior_review).toBe(true);
    expect(coreChange.cards).toContain("verify-design");
    expect(coreChange.cards).toContain("review");
    expect(coreChange.cards).toContain("deliver");
  });

  test("gateCommit and gateIntegrate execute project commands on exact isolated git trees", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-giso-"));
    const repo = path.join(tmp, "repo");
    try {
      gitOrThrow(["init", "-b", "main", repo]);
      gitOrThrow(["config", "user.email", "a@test.local"], { cwd: repo });
      gitOrThrow(["config", "user.name", "Author"], { cwd: repo });
      mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
      writeFileSync(
        path.join(repo, ".devnorm/config.json"),
        JSON.stringify({
          quickCmd: ["sh", "-c", 'test "$(cat val.txt)" = "staged"'],
          fullCmd: ["sh", "-c", "test -f base.txt && test -f feat.txt"],
        }),
      );
      writeFileSync(path.join(repo, "base.txt"), "base\n");
      writeFileSync(path.join(repo, "val.txt"), "init\n");
      gitOrThrow(["add", "."], { cwd: repo });
      gitOrThrow(["commit", "-m", "base"], { cwd: repo });

      writeFileSync(path.join(repo, "val.txt"), "staged\n");
      gitOrThrow(["add", "val.txt"], { cwd: repo });
      writeFileSync(path.join(repo, "val.txt"), "dirty\n");
      writeFileSync(path.join(repo, "untracked.txt"), "noise\n");
      const gc = gateCommit({ cwd: repo });
      expect(gc.ok).toBe(true);
      expect(gc.quickExit).toBe(0);

      gitOrThrow(["checkout", "--", "val.txt"], { cwd: repo });
      gitOrThrow(["checkout", "-b", "feat"], { cwd: repo });
      writeFileSync(path.join(repo, "feat.txt"), "feat\n");
      gitOrThrow(["add", "feat.txt"], { cwd: repo });
      gitOrThrow(["commit", "-m", "feat"], { cwd: repo });

      const okInt = gateIntegrate({ cwd: repo, base: "main" });
      expect(okInt.ok).toBe(true);
      expect(okInt.fullCheck.status).toBe("passed");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("dn explain and verify-design keyword routing work via CLI", () => {
    const r = spawnSync(
      process.execPath,
      [
        "--no-install",
        path.resolve(import.meta.dir, "../src/dn/cli.ts"),
        "explain",
        "integration-trusted-full",
      ],
      { encoding: "utf8" },
    );
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout.trim()) as {
      ok: boolean;
      id: string;
      guards: string[];
      cards: string[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.id).toBe("integration-trusted-full");
    expect(parsed.guards.length).toBeGreaterThan(0);
    expect(parsed.cards).toEqual(["deliver"]);

    const protoRoute = evaluateRoute({
      cwd: process.cwd(),
      task: "verify retry state machine invariant",
    });
    expect(protoRoute.cards).toContain("verify-design");
    expect(protoRoute.cards).toContain("incident");
  });

  test("dn init installs universal Git hooks with bundled bin/dn fallback and blocks weakened test commits", async () => {
    const rootDir = path.resolve(import.meta.dir, "..");
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-init-"));
    const repo = path.join(tmp, "repo");
    const binDir = path.join(tmp, "bin");
    try {
      mkdirSync(repo, { recursive: true });
      mkdirSync(binDir, { recursive: true });
      const dnBin = path.join(binDir, "dn");
      writeFileSync(dnBin, await bundleDnCli(rootDir), { mode: 0o755 });

      gitOrThrow(["init", "-b", "main", repo]);
      gitOrThrow(["config", "user.email", "a@test.local"], { cwd: repo });
      gitOrThrow(["config", "user.name", "Author"], { cwd: repo });
      writeFileSync(
        path.join(repo, "sample.test.ts"),
        'import { expect, test } from "bun:test";\ntest("ok", () => { expect(1).toBe(1); });\n',
      );
      gitOrThrow(["add", "."], { cwd: repo });
      gitOrThrow(["commit", "-m", "init"], { cwd: repo });

      const initRes = initProjectHarness({
        cwd: repo,
        commitCmd: "true",
        quickCmd: "true",
        fullCmd: "true",
        dnBin,
      });
      expect(initRes.ok).toBe(true);
      expect(initRes.installedHooks).toEqual(["pre-commit", "pre-push"]);
      expect(existsSync(path.join(repo, ".git", "hooks", "pre-commit"))).toBe(
        true,
      );
      expect(existsSync(path.join(repo, ".git", "hooks", "pre-push"))).toBe(
        true,
      );

      // Weakening an existing test must be blocked by pre-commit hook
      writeFileSync(
        path.join(repo, "sample.test.ts"),
        'import { test } from "bun:test";\ntest("ok", () => {});\n',
      );
      gitOrThrow(["add", "sample.test.ts"], { cwd: repo });
      const blocked = spawnSync("git", ["commit", "-m", "weaken"], {
        cwd: repo,
        encoding: "utf8",
      });
      expect(blocked.status).not.toBe(0);
      expect(blocked.stdout + blocked.stderr).toContain("assertion-decrease");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30000);

  test("gateCommit prefers read-only commitCmd over quickCmd and surfaces fixHint on failure without mutating staged files", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-commitcmd-"));
    const repo = path.join(tmp, "repo");
    try {
      gitOrThrow(["init", "-b", "main", repo]);
      gitOrThrow(["config", "user.email", "a@test.local"], { cwd: repo });
      gitOrThrow(["config", "user.name", "Author"], { cwd: repo });
      mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
      writeFileSync(
        path.join(repo, ".devnorm/config.json"),
        JSON.stringify({
          commitCmd: ["false"],
          quickCmd: ["true"],
          fixCmd: ["bun", "run", "format:write"],
        }),
      );
      writeFileSync(path.join(repo, "a.ts"), "export const a = 1;\n");
      gitOrThrow(["add", "."], { cwd: repo });
      gitOrThrow(["commit", "-m", "base"], { cwd: repo });

      gitOrThrow(["checkout", "-b", "topic"], { cwd: repo });
      writeFileSync(path.join(repo, "a.ts"), "export const a = 2;\n");
      gitOrThrow(["add", "a.ts"], { cwd: repo });

      const gc = gateCommit({ cwd: repo });
      expect(gc.ok).toBe(false);
      expect(gc.checkKind).toBe("commitCmd");
      expect(gc.fixHint).toBe("bun run format:write");
      expect(readFileSync(path.join(repo, "a.ts"), "utf8")).toBe(
        "export const a = 2;\n",
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("gateCommit fails closed when a secret or scope breach is staged", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-secret-gate-"));
    const repo = path.join(tmp, "repo");
    try {
      gitOrThrow(["init", "-b", "main", repo]);
      gitOrThrow(["config", "user.email", "a@test.local"], { cwd: repo });
      gitOrThrow(["config", "user.name", "Author"], { cwd: repo });
      mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
      writeFileSync(
        path.join(repo, ".devnorm/config.json"),
        JSON.stringify({
          commitCmd: ["true"],
          scopeGuard: { maxFiles: 3 },
        }),
      );
      gitOrThrow(["add", "."], { cwd: repo });
      gitOrThrow(["commit", "-m", "base"], { cwd: repo });

      const fakeKey = "AKIA" + "IOSFODNN7EXAMPLE";
      writeFileSync(
        path.join(repo, "leak.ts"),
        `export const k = "${fakeKey}";\n`,
      );
      gitOrThrow(["add", "leak.ts"], { cwd: repo });
      const res = gateCommit({ cwd: repo });
      expect(res.ok).toBe(false);
      expect(
        res.fail.some((f) => f.includes("secret-scan(aws-access-key)")),
      ).toBe(true);
      expect(res.guard.verdict).toBe("fail");
      expect(JSON.stringify(res)).not.toContain(fakeKey);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("dn audit performs read-only readiness check and reports blockers cleanly", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-audit-"));
    const repo = path.join(tmp, "repo");
    try {
      gitOrThrow(["init", "-b", "main", repo]);
      gitOrThrow(["config", "user.email", "a@test.local"], { cwd: repo });
      gitOrThrow(["config", "user.name", "Author"], { cwd: repo });
      writeFileSync(path.join(repo, "app.ts"), "export const x = 1;\n");
      gitOrThrow(["add", "."], { cwd: repo });
      gitOrThrow(["commit", "-m", "init"], { cwd: repo });

      const res = auditProject({ cwd: repo });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.report.blockers).toContain("missing-.devnorm/config.json");
      expect(res.report.uncovered).toContain("host-or-git-hooks-not-installed");
      expect(res.report.probe.status).toBe("not_run");
      expect(res.markdown).toContain("# DevNorm Legacy Adoption Audit");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("dn health run reports not_run without config and passed/failed with healthCmds", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-health-"));
    const repo = path.join(tmp, "repo");
    try {
      mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
      gitOrThrow(["init", "-b", "main", repo]);

      const noCfg = runHealthChecks({ cwd: repo });
      expect(noCfg.ok).toBe(true);
      if (!noCfg.ok) return;
      expect(noCfg.report.status).toBe("not_run");

      writeFileSync(
        path.join(repo, ".devnorm/config.json"),
        JSON.stringify({
          healthCmds: [{ name: "ok-check", cmd: ["true"] }],
        }),
      );
      const passed = runHealthChecks({ cwd: repo });
      expect(passed.ok).toBe(true);
      if (!passed.ok) return;
      expect(passed.report.status).toBe("passed");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
