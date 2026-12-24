import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runInProcess } from "../src/dn/cli-core.ts";
import {
  gateCommit,
  gateIntegrate,
  gatePush,
  ProjectConfigSchema,
} from "../src/dn/gates.ts";
import { EMPTY_TREE_SHA } from "../src/dn/verify.ts";
import { gitOrThrow } from "../src/shared/git.ts";

const tempRoots: string[] = [];

function mkTemp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function initGitRepo(prefix: string): string {
  const dir = mkTemp(prefix);
  gitOrThrow(["init", "-qb", "main"], { cwd: dir });
  gitOrThrow(["config", "user.name", "DevNorm Test"], { cwd: dir });
  gitOrThrow(["config", "user.email", "test@devnorm.invalid"], { cwd: dir });
  gitOrThrow(["config", "commit.gpgsign", "false"], { cwd: dir });
  return dir;
}

function runCli(args: string[], cwd: string) {
  const { exitCode, stdout } = runInProcess(args, cwd);
  const trimmed = stdout.trim();
  return {
    exitCode,
    raw: stdout,
    json:
      trimmed.startsWith("{") || trimmed.startsWith("[")
        ? (JSON.parse(trimmed) as Record<string, unknown>)
        : null,
  };
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("DevNorm 2.0 CLI surface", () => {
  test("capabilities reports protocolVersion 2 and exact 15 operations", () => {
    const cwd = mkTemp("dn-v2-cap-");
    const res = runCli(["capabilities", "--json"], cwd);
    expect(res.exitCode).toBe(0);
    expect(res.json?.ok).toBe(true);
    expect(res.json?.protocolVersion).toBe(2);
    expect(res.json?.operations).toEqual([
      "capabilities",
      "init",
      "audit",
      "route",
      "explain",
      "guard tests",
      "verify",
      "review prep",
      "gate commit",
      "gate integrate",
      "gate push",
      "op record",
      "op status",
      "health run",
      "health feedback",
    ]);
  });

  test("ProjectConfigSchema is strict and rejects removed v1 fields", () => {
    expect(
      ProjectConfigSchema.safeParse({
        commitCmd: ["bun", "test"],
        antiPatterns: { mode: "warn" },
        secretScan: { enabled: true, allowPaths: ["fixtures/**"] },
        scopeGuard: { allowPaths: ["src/**"], maxFiles: 10 },
      }).success,
    ).toBe(true);
    for (const removed of [
      { roles: { review: "deep" } },
      { requireReleaseReview: true },
      { hooksInstalled: true },
      { reuseFull: true },
    ]) {
      expect(ProjectConfigSchema.safeParse(removed).success).toBe(false);
    }
  });

  test("route is stateless, returns currentCards without recommended_roles, and respects #9 keywords", () => {
    const cwd = initGitRepo("dn-v2-route-");
    const direct = runCli(
      ["route", "--task", "Adjust button contrast", "--direct"],
      cwd,
    );
    expect(direct.exitCode).toBe(0);
    expect(direct.json?.class).toBe("direct");
    expect(direct.json?.prior_review).toBe(false);
    expect(direct.json?.recommended_roles).toBeUndefined();
    expect(direct.json?.taskRoutePersisted).toBeUndefined();
    expect(direct.json?.cards).toEqual(["implement"]);
    expect(direct.json?.currentCards).toEqual(["implement"]);

    const formal = runCli(
      [
        "route",
        "--task",
        "Design idempotent retry state machine",
        "--core-product",
      ],
      cwd,
    );
    expect(formal.exitCode).toBe(0);
    expect(formal.json?.class).toBe("formal");
    expect(formal.json?.prior_review).toBe(true);
    expect(formal.json?.cards).toEqual([
      "design",
      "verify-design",
      "implement",
      "incident",
      "review",
      "deliver",
    ]);
    expect(formal.json?.currentCards).toEqual([
      "design",
      "verify-design",
      "incident",
    ]);

    const incomplete = runCli(["route", "--task", "Refactor parser"], cwd);
    expect(incomplete.exitCode).toBe(1);
    expect(incomplete.json?.error).toBe("incomplete-route-facts");

    const removedFlag = runCli(
      ["route", "--task", "Test", "--direct", "--task-id", "T1"],
      cwd,
    );
    expect(removedFlag.exitCode).toBe(2);
    expect(removedFlag.json?.error).toBe("unknown-flag:--task-id");
  });

  test("explain returns all 8 core rules with v2 card bindings", () => {
    const cwd = mkTemp("dn-v2-explain-");
    const all = runCli(["explain"], cwd);
    expect(all.exitCode).toBe(0);
    const rules = all.json?.rules as Array<{ id: string; cards: string[] }>;
    expect(rules).toHaveLength(8);
    const bd = runCli(["explain", "bounded-dispatch"], cwd);
    expect(bd.exitCode).toBe(0);
    expect(bd.json?.cards).toEqual(["incident"]);
    expect(String(bd.json?.summary)).toContain("dn op record");
  });

  test("init installs pre-commit/pre-push hooks without hooksInstalled or SQLite ledger", () => {
    const repo = initGitRepo("dn-v2-init-");
    writeFileSync(path.join(repo, "a.ts"), "export const a = 1;\n");
    gitOrThrow(["add", "a.ts"], { cwd: repo });
    gitOrThrow(["commit", "-qm", "init"], { cwd: repo });

    const res = runCli(
      [
        "init",
        "--cwd",
        repo,
        "--commit",
        "true",
        "--quick",
        "true",
        "--full",
        "true",
      ],
      repo,
    );
    expect(res.exitCode).toBe(0);
    expect(res.json?.ok).toBe(true);
    const cfg = JSON.parse(
      readFileSync(path.join(repo, ".devnorm", "config.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(cfg.hooksInstalled).toBeUndefined();
    expect(cfg.targetBranches).toEqual(["main"]);
    expect(existsSync(path.join(repo, ".git", "hooks", "pre-commit"))).toBe(
      true,
    );
    expect(existsSync(path.join(repo, ".git", "hooks", "pre-push"))).toBe(true);

    const rejected = runCli(
      ["init", "--cwd", repo, "--project-id", "legacy"],
      repo,
    );
    expect(rejected.exitCode).toBe(2);
    expect(rejected.json?.error).toBe("unknown-flag:--project-id");
  });

  test("health feedback drafts offline without SQLite and rejects removed --finding", () => {
    const cwd = mkTemp("dn-v2-health-");
    const jsonDraft = runCli(
      ["health", "feedback", "--type", "defect", "--format", "json"],
      cwd,
    );
    expect(jsonDraft.exitCode).toBe(0);
    expect(jsonDraft.json?.formatVersion).toBe(1);
    expect(jsonDraft.json?.type).toBe("defect");

    const mdDraft = runCli(["health", "feedback", "--format", "md"], cwd);
    expect(mdDraft.exitCode).toBe(0);
    expect(mdDraft.raw).toContain("# DevNorm Feedback · local draft");

    const oldFlag = runCli(["health", "feedback", "--finding", "f1"], cwd);
    expect(oldFlag.exitCode).toBe(2);
    const oldSub = runCli(["health", "open", "--cycle", "c1"], cwd);
    expect(oldSub.exitCode).toBe(2);
  });

  test("dn verify handles clean pass, root-commit fallback, dirty pending, missing cmd pending, and symlink --out rejection", () => {
    const repo = initGitRepo("dn-v2-verify-");
    mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({ quickCmd: ["true"], fullCmd: ["true"] }),
    );
    writeFileSync(path.join(repo, "src.ts"), "export const x = 1;\n");
    gitOrThrow(["add", "."], { cwd: repo });
    gitOrThrow(["commit", "-qm", "root"], { cwd: repo });

    // Clean root commit: falls back to EMPTY_TREE_SHA and passes isolated
    const outJson = path.join(repo, "receipt.json");
    const clean = runCli(
      ["verify", "--cwd", repo, "--mode", "quick", "--out", outJson],
      repo,
    );
    expect(clean.exitCode).toBe(0);
    expect(clean.json?.schemaVersion).toBe(2);
    expect(clean.json?.verdict).toBe("pass");
    expect(clean.json?.baseSha).toBe(EMPTY_TREE_SHA);
    expect((clean.json?.check as { isolated: boolean }).isolated).toBe(true);
    expect(existsSync(outJson)).toBe(true);

    // Dirty tree: NEVER returns pass even if check exits 0
    writeFileSync(path.join(repo, "src.ts"), "export const x = 2;\n");
    const dirty = runCli(["verify", "--cwd", repo, "--mode", "quick"], repo);
    expect(dirty.exitCode).toBe(1);
    expect(dirty.json?.dirty).toBe(true);
    expect(dirty.json?.verdict).toBe("pending");

    // Clean commit with failing command: fail dominates
    gitOrThrow(["add", "src.ts"], { cwd: repo });
    gitOrThrow(["commit", "-qm", "second"], { cwd: repo });
    const failing = runCli(["verify", "--cwd", repo, "--cmd", "false"], repo);
    expect(failing.exitCode).toBe(1);
    expect(failing.json?.verdict).toBe("fail");

    // Symlink --out rejected
    const linkTarget = path.join(mkTemp("dn-v2-sym-"), "target.json");
    writeFileSync(linkTarget, "{}");
    const symOut = path.join(repo, "sym.json");
    symlinkSync(linkTarget, symOut);
    const symRes = runCli(["verify", "--cwd", repo, "--out", symOut], repo);
    expect(symRes.exitCode).toBe(1);
    expect(String(symRes.json?.error)).toContain("unsafe-out-path");
  });

  test("dn review prep resolves default base distinct from candidate, enforces path confinement, and safely cleans up linked worktrees", () => {
    const repo = initGitRepo("dn-v2-rev-");
    writeFileSync(path.join(repo, "a.ts"), "export const a = 1;\n");
    gitOrThrow(["add", "a.ts"], { cwd: repo });
    gitOrThrow(["commit", "-qm", "base"], { cwd: repo });
    gitOrThrow(["checkout", "-qb", "feat"], { cwd: repo });
    mkdirSync(path.join(repo, "src", "auth"), { recursive: true });
    writeFileSync(
      path.join(repo, "src", "auth", "policy.ts"),
      "export const allow = true;\n",
    );
    gitOrThrow(["add", "."], { cwd: repo });
    gitOrThrow(["commit", "-qm", "feat"], { cwd: repo });

    // Refuse unsafe --out inside repoRoot/.git or existing path
    const existing = mkTemp("dn-v2-exist-");
    expect(
      runCli(["review", "prep", "--cwd", repo, "--out", existing], repo)
        .exitCode,
    ).toBe(2);
    expect(
      runCli(
        [
          "review",
          "prep",
          "--cwd",
          repo,
          "--out",
          path.join(repo, ".git", "wt"),
        ],
        repo,
      ).exitCode,
    ).toBe(2);

    // Valid prep
    const prepOut = path.join(mkTemp("dn-v2-wt-parent-"), "review-wt");
    const prep = runCli(
      ["review", "prep", "--cwd", repo, "--out", prepOut],
      repo,
    );
    expect(prep.exitCode).toBe(0);
    expect(prep.json?.ok).toBe(true);
    expect(prep.json?.worktreePath).toBe(realpathSync(prepOut));
    expect(prep.json?.baseSha).not.toBe(prep.json?.candidateSha);
    expect(
      (prep.json?.riskSignals as string[]).some((s) =>
        s.includes("touches-boundary-or-migration"),
      ),
    ).toBe(true);

    // Refuse cleanup of main worktree
    const mainClean = runCli(
      ["review", "prep", "--cwd", repo, "--cleanup", repo],
      repo,
    );
    expect(mainClean.exitCode).toBe(2);
    expect(String(mainClean.json?.error)).toContain(
      "refusing-to-remove-main-worktree",
    );

    // Cleanup linked worktree succeeds
    const clean = runCli(
      ["review", "prep", "--cwd", repo, "--cleanup", prepOut],
      repo,
    );
    expect(clean.exitCode).toBe(0);
    expect(clean.json?.action).toBe("cleanup");
    expect(existsSync(prepOut)).toBe(false);
  });

  test("dn op enforces monotonic Retry.tla state machine, exact replay, permissions, and corrupt store fail-closed", () => {
    const cwd = mkTemp("dn-v2-op-cwd-");
    const storeDir = path.join(mkTemp("dn-v2-op-store-"), "ops");

    // started -> exact replay deduplicated -> unknown -> cannot go back to started -> failed (terminal)
    const s1 = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "started",
        "--key",
        "k1",
      ],
      cwd,
    );
    expect(s1.exitCode).toBe(0);
    expect(s1.json?.deduplicated).toBe(false);

    // Check 0o700 dir / 0o600 file permissions
    expect(lstatSync(storeDir).mode & 0o777).toBe(0o700);
    expect(lstatSync(path.join(storeDir, "ops.jsonl")).mode & 0o777).toBe(
      0o600,
    );

    const replay = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "started",
        "--key",
        "k1",
      ],
      cwd,
    );
    expect(replay.exitCode).toBe(0);
    expect(replay.json?.deduplicated).toBe(true);

    // Conflict on mismatched target
    const conflict = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "staging",
        "--status",
        "unknown",
      ],
      cwd,
    );
    expect(conflict.exitCode).toBe(1);
    expect(String(conflict.json?.error)).toContain("op-id-conflict");

    // started -> safeToRetry=false
    const stStarted = runCli(
      ["op", "status", "--store", storeDir, "--id", "op-1"],
      cwd,
    );
    expect(
      (stStarted.json?.ops as Array<{ safeToRetry: boolean }>)[0]?.safeToRetry,
    ).toBe(false);

    // started -> unknown (safeToRetry=false)
    const unk = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "unknown",
      ],
      cwd,
    );
    expect(unk.exitCode).toBe(0);
    expect((unk.json?.op as { safeToRetry: boolean }).safeToRetry).toBe(false);

    // unknown -> started rejected
    const back = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "started",
      ],
      cwd,
    );
    expect(back.exitCode).toBe(1);
    expect(String(back.json?.error)).toContain("invalid-op-transition");

    // unknown -> failed (terminal per Retry.tla NewIdAfterResult)
    const fail1 = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "failed",
      ],
      cwd,
    );
    expect(fail1.exitCode).toBe(0);

    // failed -> succeeded rejected (must mint new ID)
    const afterFail = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-1",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "succeeded",
      ],
      cwd,
    );
    expect(afterFail.exitCode).toBe(1);
    expect(String(afterFail.json?.error)).toContain("op-already-terminal");

    // status is read-only and reports safeToRetry=true only for confirmed failed
    const st = runCli(
      ["op", "status", "--store", storeDir, "--id", "op-1"],
      cwd,
    );
    expect(st.exitCode).toBe(0);
    const ops = st.json?.ops as Array<{
      status: string;
      safeToRetry: boolean;
      history: unknown[];
    }>;
    expect(ops).toHaveLength(1);
    expect(ops[0]?.status).toBe("failed");
    expect(ops[0]?.safeToRetry).toBe(true);
    expect(ops[0]?.history).toHaveLength(3);

    // succeeded op reports safeToRetry=false
    const okOp = runCli(
      [
        "op",
        "record",
        "--store",
        storeDir,
        "--id",
        "op-2",
        "--action",
        "deploy",
        "--target",
        "prod",
        "--status",
        "succeeded",
      ],
      cwd,
    );
    expect(okOp.exitCode).toBe(0);
    expect((okOp.json?.op as { safeToRetry: boolean }).safeToRetry).toBe(false);

    // Corrupt JSONL fails closed
    writeFileSync(path.join(storeDir, "ops.jsonl"), "{broken\n", { flag: "a" });
    const corrupt = runCli(["op", "status", "--store", storeDir], cwd);
    expect(corrupt.exitCode).toBe(1);
    expect(String(corrupt.json?.error)).toContain("corrupt-op-store");
  });

  test("gate commit, gate integrate, and gate push work cleanly without SQLite", () => {
    const repo = initGitRepo("dn-v2-gates-");
    const remote = mkTemp("dn-v2-remote-");
    gitOrThrow(["init", "--bare", "-qb", "main"], { cwd: remote });
    gitOrThrow(["remote", "add", "origin", remote], { cwd: repo });

    mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["true"],
        targetBranches: ["main"],
      }),
    );
    writeFileSync(path.join(repo, "app.ts"), "export const v = 1;\n");
    gitOrThrow(["add", "."], { cwd: repo });
    const commitRes = gateCommit({ cwd: repo });
    expect(commitRes.ok).toBe(true);
    gitOrThrow(["commit", "-qm", "base"], { cwd: repo });
    const baseSha = gitOrThrow(["rev-parse", "HEAD"], { cwd: repo }).trim();

    gitOrThrow(["checkout", "-qb", "topic"], { cwd: repo });
    writeFileSync(path.join(repo, "app.ts"), "export const v = 2;\n");
    gitOrThrow(["add", "app.ts"], { cwd: repo });
    gitOrThrow(["commit", "-qm", "topic"], { cwd: repo });

    const integ = gateIntegrate({ cwd: repo, base: "main" });
    expect(integ.ok).toBe(true);
    expect(integ.fullCheck.status).toBe("passed");

    gitOrThrow(["push", "-q", "origin", "main"], { cwd: repo });
    const readback = gatePush({
      cwd: repo,
      remote: "origin",
      readbackRef: "refs/heads/main",
      expectedSha: baseSha,
    });
    expect(readback.ok).toBe(true);
    expect(readback.readback).toBe("confirmed");
  });

  test("gate integrate and gate push --pre-push accept legacy v1 keys in historical base/remote configs", () => {
    const repo = initGitRepo("dn-v2-legacy-cfg-");
    mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["true"],
        targetBranches: ["main"],
        requireReleaseReview: true,
        hooksInstalled: false,
        roles: { review: { tier: "deep" } },
      }),
    );
    writeFileSync(path.join(repo, "app.ts"), "export const v = 1;\n");
    gitOrThrow(["add", "."], { cwd: repo });
    gitOrThrow(["commit", "-qm", "v1 base"], { cwd: repo });
    const baseSha = gitOrThrow(["rev-parse", "HEAD"], { cwd: repo }).trim();

    gitOrThrow(["checkout", "-qb", "upgrade-v2"], { cwd: repo });
    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["true"],
        targetBranches: ["main"],
        antiPatterns: { mode: "warn" },
        secretScan: { enabled: true },
      }),
    );
    writeFileSync(path.join(repo, "app.ts"), "export const v = 2;\n");
    gitOrThrow(["add", "."], { cwd: repo });
    gitOrThrow(["commit", "-qm", "v2 upgrade"], { cwd: repo });
    const headSha = gitOrThrow(["rev-parse", "HEAD"], { cwd: repo }).trim();

    const integ = gateIntegrate({ cwd: repo, base: "main" });
    expect(integ.ok).toBe(true);
    expect(integ.fullCheck.status).toBe("passed");

    const prePush = gatePush({
      cwd: repo,
      prePush: true,
      prePushStdin: `refs/heads/main ${headSha} refs/heads/main ${baseSha}\n`,
    });
    expect(prePush.ok).toBe(true);
  });

  test("gate commit, guard tests, and gate push --pre-push handle v1 HEAD config during v2 upgrade", () => {
    const repo = initGitRepo("dn-v2-head-cfg-");
    mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["true"],
        targetBranches: ["main"],
        requireReleaseReview: true,
        hooksInstalled: true,
        roles: { review: { tier: "deep" } },
      }),
    );
    writeFileSync(path.join(repo, "app.ts"), "export const v = 1;\n");
    gitOrThrow(["add", "."], { cwd: repo });
    gitOrThrow(["commit", "-qm", "v1 base"], { cwd: repo });
    const baseSha = gitOrThrow(["rev-parse", "HEAD"], { cwd: repo }).trim();

    gitOrThrow(["checkout", "-qb", "upgrade-v2"], { cwd: repo });
    writeFileSync(path.join(repo, "app.ts"), "export const v = 2;\n");
    gitOrThrow(["add", "app.ts"], { cwd: repo });
    const blocked = runCli(["gate", "commit"], repo);
    expect(blocked.exitCode).toBe(1);
    expect(blocked.json?.error).toBe("commit-input: invalid schema");

    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["true"],
        targetBranches: ["main"],
        antiPatterns: { mode: "warn" },
        secretScan: { enabled: true },
      }),
    );
    gitOrThrow(["add", ".devnorm/config.json", "app.ts"], { cwd: repo });
    const committed = runCli(["gate", "commit"], repo);
    expect(committed.exitCode).toBe(0);
    expect(committed.json).toMatchObject({
      ok: true,
      guard: { verdict: "pass" },
      checkStatus: "passed",
    });
    const guarded = runCli(["guard", "tests"], repo);
    expect(guarded.exitCode).toBe(0);
    expect(guarded.json?.verdict).toBe("pass");

    gitOrThrow(["commit", "-qm", "v2 upgrade"], { cwd: repo });
    const upgradeSha = gitOrThrow(["rev-parse", "HEAD"], { cwd: repo }).trim();

    gitOrThrow(["checkout", "-q", "main"], { cwd: repo });
    const prePushFromV1Head = gatePush({
      cwd: repo,
      prePush: true,
      prePushStdin: `refs/heads/main ${upgradeSha} refs/heads/main ${baseSha}\n`,
    });
    expect(prePushFromV1Head.ok).toBe(true);

    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["false"],
        targetBranches: ["main"],
        hooksInstalled: true,
      }),
    );
    gitOrThrow(["add", ".devnorm/config.json"], { cwd: repo });
    gitOrThrow(["commit", "-qm", "v1 target fullCmd false"], { cwd: repo });

    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        quickCmd: ["true"],
        fullCmd: ["true"],
      }),
    );
    gitOrThrow(["add", ".devnorm/config.json"], { cwd: repo });
    const targetResult = gateCommit({ cwd: repo });
    expect(targetResult.ok).toBe(false);
    expect(targetResult.isTargetBranch).toBe(true);
    expect(targetResult.checkStatus).toBe("failed");
  });

  test("gate commit and guard tests report configSource and offending keys on schema errors", () => {
    const repo = initGitRepo("dn-v2-schema-diag-");
    mkdirSync(path.join(repo, ".devnorm"), { recursive: true });
    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: ["true"],
        hooksInstalled: true,
      }),
    );
    gitOrThrow(["add", ".devnorm/config.json"], { cwd: repo });

    const gateIndexErr = runCli(["gate", "commit"], repo);
    expect(gateIndexErr.exitCode).toBe(1);
    expect(gateIndexErr.json).toMatchObject({
      ok: false,
      error: "commit-input: invalid schema",
      configSource: ":.devnorm/config.json",
    });
    expect(gateIndexErr.json?.configIssues).toEqual([
      "unrecognized key(s): hooksInstalled",
    ]);
    expect(String(gateIndexErr.json?.detail)).toContain(
      ":.devnorm/config.json",
    );
    expect(String(gateIndexErr.json?.detail)).toContain("hooksInstalled");

    const guardIndexErr = runCli(["guard", "tests"], repo);
    expect(guardIndexErr.exitCode).toBe(1);
    expect(guardIndexErr.json).toMatchObject({
      ok: false,
      verdict: "error",
      error: "invalid schema",
      configSource: ":.devnorm/config.json",
    });
    expect(guardIndexErr.json?.configIssues).toEqual([
      "unrecognized key(s): hooksInstalled",
    ]);

    writeFileSync(
      path.join(repo, ".devnorm", "config.json"),
      JSON.stringify({
        commitCmd: "not-an-array",
      }),
    );
    gitOrThrow(["add", ".devnorm/config.json"], { cwd: repo });
    gitOrThrow(["commit", "-qm", "invalid head config"], { cwd: repo });
    const headSha = gitOrThrow(["rev-parse", "HEAD"], { cwd: repo }).trim();

    const gateHeadErr = runCli(["gate", "commit"], repo);
    expect(gateHeadErr.exitCode).toBe(1);
    expect(gateHeadErr.json).toMatchObject({
      ok: false,
      error: "commit-input: invalid schema",
      configSource: `${headSha}:.devnorm/config.json`,
    });
    expect(
      (gateHeadErr.json?.configIssues as string[]).some((issue) =>
        issue.includes("commitCmd"),
      ),
    ).toBe(true);
  });
});
