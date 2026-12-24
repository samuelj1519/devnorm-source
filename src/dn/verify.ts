import {
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { runGitTestGuard } from "../guard/test-guard.ts";
import { runCheckedStep } from "../shared/diagnostic.ts";
import {
  getHeadCommit,
  getHeadTree,
  git,
  isCleanWorkingTree,
  resolveGitRepoRoot,
} from "../shared/git.ts";
import { loadProjectConfig, materializeTreeIsolated } from "./gates.ts";

export const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export type VerifyMode = "quick" | "full" | "commit";
export type VerifyVerdict = "pass" | "pending" | "fail";

export interface VerifyReceipt {
  ok: boolean;
  schemaVersion: 2;
  generatedAt: string;
  repoRoot: string;
  branch: string | null;
  headSha: string | null;
  headTree: string | null;
  baseSha: string | null;
  dirty: boolean;
  mode: VerifyMode;
  verdict: VerifyVerdict;
  guard: {
    verdict: "pass" | "pending" | "fail" | "error";
    violations: unknown[];
    pending: unknown[];
    warnings: unknown[];
    secrets: unknown[];
    scopeViolations: unknown[];
  };
  check: {
    cmd: string[] | null;
    status: "passed" | "failed" | "interrupted" | "not_run";
    exit: number | null;
    elapsedMs: number;
    isolated: boolean;
    detail?: string | undefined;
  };
  uncovered: string[];
  fail: string[];
}

function splitCommand(raw: string): string[] {
  return raw.trim().split(/\s+/).filter(Boolean);
}

function writeAtomicNoSymlink(
  targetPath: string,
  content: string,
): { ok: true; path: string } | { ok: false; error: string } {
  const abs = path.resolve(targetPath);
  try {
    if (existsSync(abs)) {
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) {
        return {
          ok: false,
          error: `unsafe-out-path: refusing to overwrite symlink ${abs}`,
        };
      }
      if (st.isDirectory()) {
        return {
          ok: false,
          error: `unsafe-out-path: target is a directory ${abs}`,
        };
      }
    }
    const parent = path.dirname(abs);
    mkdirSync(parent, { recursive: true });
    const tmp = path.join(
      parent,
      `.devnorm-verify-${process.pid}-${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(tmp, content, "utf8");
      renameSync(tmp, abs);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
    return { ok: true, path: abs };
  } catch (err) {
    return {
      ok: false,
      error: `write-out-failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function renderDnVerifyMarkdown(r: VerifyReceipt): string {
  const lines: string[] = [];
  lines.push("# DevNorm Verification Receipt");
  lines.push("");
  lines.push(`- **Verdict**: \`${r.verdict.toUpperCase()}\``);
  lines.push(`- **Mode**: \`${r.mode}\``);
  lines.push(`- **Generated**: ${r.generatedAt}`);
  lines.push(`- **Branch**: \`${r.branch ?? "detached"}\``);
  lines.push(
    `- **HEAD**: \`${r.headSha ?? "unborn"}\` (tree \`${r.headTree ?? "none"}\`, ${r.dirty ? "dirty" : "clean"})`,
  );
  if (r.baseSha) lines.push(`- **Base**: \`${r.baseSha}\``);
  lines.push(
    `- **Guard**: \`${r.guard.verdict}\` (violations=${r.guard.violations.length}, pending=${r.guard.pending.length}, warnings=${r.guard.warnings.length}, secrets=${r.guard.secrets.length}, scope=${r.guard.scopeViolations.length})`,
  );
  lines.push(
    `- **Check**: \`${r.check.status}\`${r.check.cmd ? ` — \`${r.check.cmd.join(" ")}\` (${r.check.elapsedMs}ms, isolated=${String(r.check.isolated)}, exit=${String(r.check.exit)})` : ""}`,
  );
  if (r.fail.length > 0) {
    lines.push("");
    lines.push("## Failures");
    for (const f of r.fail) lines.push(`- ${f}`);
  }
  if (r.uncovered.length > 0) {
    lines.push("");
    lines.push("## Uncovered");
    for (const u of r.uncovered) lines.push(`- ${u}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function runDnVerify(opts: {
  cwd: string;
  mode?: VerifyMode | undefined;
  cmd?: string | undefined;
  base?: string | undefined;
  format?: "json" | "md" | undefined;
  out?: string | undefined;
}):
  | {
      ok: true;
      format: "json" | "md";
      receipt: VerifyReceipt;
      markdown: string;
      outPath: string | null;
    }
  | { ok: false; error: string; exitCode?: number } {
  const repoRoot = resolveGitRepoRoot(opts.cwd);
  if (!repoRoot) {
    return { ok: false, error: `not-a-git-repo:${opts.cwd}`, exitCode: 1 };
  }

  const mode: VerifyMode = opts.mode ?? "quick";
  const format = opts.format ?? "json";
  const branchRes = git(["symbolic-ref", "--short", "HEAD"], { cwd: repoRoot });
  const branch = branchRes.code === 0 ? branchRes.stdout.trim() : null;

  let headSha: string | null = null;
  let headTree: string | null = null;
  try {
    headSha = getHeadCommit(repoRoot);
    headTree = getHeadTree(repoRoot);
  } catch {
    headSha = null;
    headTree = null;
  }

  const dirty = !isCleanWorkingTree(repoRoot);
  const cfg = loadProjectConfig(repoRoot);

  // Determine guard mode & base SHA per contract #7 + #9 #3
  let guardMode: "staged" | "range" = "staged";
  let baseSha: string | null = null;
  if (opts.base) {
    const resolvedBase = git(
      ["rev-parse", "--verify", `${opts.base}^{commit}`],
      {
        cwd: repoRoot,
      },
    );
    if (resolvedBase.code !== 0 || !resolvedBase.stdout.trim()) {
      return {
        ok: false,
        error: `invalid-base:${opts.base}`,
        exitCode: 2,
      };
    }
    baseSha = resolvedBase.stdout.trim();
    guardMode = "range";
  } else {
    const stagedDiff = git(["diff", "--cached", "--name-only"], {
      cwd: repoRoot,
    });
    if (stagedDiff.code === 0 && stagedDiff.stdout.trim().length > 0) {
      guardMode = "staged";
      baseSha = headSha;
    } else if (headSha) {
      const parentRes = git(["rev-parse", "--verify", `${headSha}^`], {
        cwd: repoRoot,
      });
      if (parentRes.code === 0 && parentRes.stdout.trim()) {
        baseSha = parentRes.stdout.trim();
      } else {
        baseSha = EMPTY_TREE_SHA;
      }
      guardMode = "range";
    }
  }

  const fail: string[] = [];
  const uncovered: string[] = [];
  let guardSummary: VerifyReceipt["guard"] = {
    verdict: "pass",
    violations: [],
    pending: [],
    warnings: [],
    secrets: [],
    scopeViolations: [],
  };

  if (headSha || guardMode === "staged") {
    try {
      const rawGuard = runGitTestGuard({
        cwd: repoRoot,
        mode: guardMode,
        base: guardMode === "range" ? (baseSha ?? undefined) : undefined,
        head: guardMode === "range" ? (headSha ?? undefined) : undefined,
        allowFile: cfg?.allowFile,
        antiPatterns: cfg?.antiPatterns,
        secretScan: cfg?.secretScan,
        scopeGuard: cfg?.scopeGuard,
      });
      guardSummary = {
        verdict: rawGuard.verdict,
        violations: rawGuard.violations,
        pending: rawGuard.pending,
        warnings: rawGuard.antiPatterns,
        secrets: rawGuard.secretFindings,
        scopeViolations: rawGuard.scopeViolations,
      };
      for (const v of rawGuard.violations) {
        fail.push(`test-guard(${v.rule}): ${v.file} - ${v.detail}`);
      }
      for (const s of rawGuard.secretFindings) {
        fail.push(
          `secret-scan(${s.rule}): ${s.file}:${s.line} - ${s.matchPreview}`,
        );
      }
      for (const sc of rawGuard.scopeViolations) {
        fail.push(`scope-guard(${sc.rule}): ${sc.detail}`);
      }
      for (const ap of rawGuard.antiPatterns) {
        if (ap.severity === "error") {
          fail.push(
            `anti-pattern(${ap.rule}): ${ap.file}:${ap.line} - ${ap.detail}`,
          );
        }
      }
    } catch (err) {
      guardSummary = {
        verdict: "error",
        violations: [],
        pending: [],
        warnings: [],
        secrets: [],
        scopeViolations: [],
      };
      fail.push(
        `test-guard: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    uncovered.push("unborn-head:no-commits-to-guard");
  }

  let cmd: string[] | null = null;
  if (opts.cmd) {
    cmd = splitCommand(opts.cmd);
    if (cmd.length === 0) {
      return { ok: false, error: "empty-value:--cmd", exitCode: 2 };
    }
  } else if (cfg) {
    if (mode === "full") cmd = cfg.fullCmd ?? null;
    else if (mode === "commit") cmd = cfg.commitCmd ?? cfg.quickCmd ?? null;
    else cmd = cfg.quickCmd ?? cfg.commitCmd ?? null;
  }

  let check: VerifyReceipt["check"] = {
    cmd,
    status: "not_run",
    exit: null,
    elapsedMs: 0,
    isolated: false,
  };

  if (dirty) {
    uncovered.push(
      "dirty-working-tree:receipt-cannot-be-trusted-as-clean-commit-pass",
    );
  }

  if (!cmd) {
    uncovered.push(`no-check-command-configured-for-mode:${mode}`);
  } else {
    const useIsolated = !dirty && Boolean(headTree);
    let execDir = repoRoot;
    let isoDir: string | null = null;
    const t0 = performance.now();
    try {
      if (useIsolated && headTree) {
        isoDir = materializeTreeIsolated(repoRoot, headTree);
        execDir = isoDir;
      }
      const { DEVNORM_TRUSTED_FULL_SHA256: _, ...env } = process.env;
      const step = runCheckedStep(`verify ${cmd[0]}`, cmd, execDir, env);
      const status = step.status ?? (step.exit === 0 ? "passed" : "failed");
      const elapsedMs = Math.round(performance.now() - t0);
      check = {
        cmd,
        status,
        exit: step.status ? step.processExit : step.exit,
        elapsedMs,
        isolated: useIsolated,
        ...(step.detail ? { detail: step.detail.slice(0, 500) } : {}),
      };
      if (status !== "passed") {
        fail.push(
          `check(${mode}) ${status} exit=${String(check.exit)}${step.detail ? `: ${step.detail.slice(0, 300)}` : ""}`,
        );
      }
    } catch (err) {
      const elapsedMs = Math.round(performance.now() - t0);
      check = {
        cmd,
        status: "failed",
        exit: 1,
        elapsedMs,
        isolated: useIsolated,
        detail: err instanceof Error ? err.message : String(err),
      };
      fail.push(`check(${mode}) error: ${check.detail}`);
    } finally {
      if (isoDir) rmSync(isoDir, { recursive: true, force: true });
    }
  }

  // Exact verdict precedence per #9 #3:
  // fail > pending (guard pending, check not_run, or dirty === true) > pass
  let verdict: VerifyVerdict;
  if (
    guardSummary.verdict === "fail" ||
    guardSummary.verdict === "error" ||
    check.status === "failed" ||
    check.status === "interrupted" ||
    fail.length > 0
  ) {
    verdict = "fail";
  } else if (
    guardSummary.verdict === "pending" ||
    check.status === "not_run" ||
    dirty
  ) {
    verdict = "pending";
  } else {
    verdict = "pass";
  }

  const receipt: VerifyReceipt = {
    ok: verdict === "pass",
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    repoRoot,
    branch,
    headSha,
    headTree,
    baseSha,
    dirty,
    mode,
    verdict,
    guard: guardSummary,
    check,
    uncovered,
    fail,
  };
  const markdown = renderDnVerifyMarkdown(receipt);

  let outPath: string | null = null;
  if (opts.out) {
    const written = writeAtomicNoSymlink(
      opts.out,
      format === "md" ? markdown : JSON.stringify(receipt, null, 2) + "\n",
    );
    if (!written.ok) {
      return { ok: false, error: written.error, exitCode: 1 };
    }
    outPath = written.path;
  }

  return { ok: true, format, receipt, markdown, outPath };
}
