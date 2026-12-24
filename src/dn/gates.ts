import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { runGitTestGuard } from "../guard/test-guard.ts";
import { runCheckedStep } from "../shared/diagnostic.ts";
import {
  getHeadCommit,
  getStagedTree,
  git,
  gitBuffer,
  gitOrThrow,
  resolveGitRepoRoot,
  resolvePushRemoteUrl,
} from "../shared/git.ts";
import { withWaitProgress } from "../shared/wait-progress.ts";

export const HealthCheckConfigSchema = z
  .object({
    name: z.string().trim().min(1),
    cmd: z
      .array(z.string().min(1))
      .min(1)
      .refine((arr) => arr[0]!.trim().length > 0, {
        message: "healthCmds[].cmd[0] must not be blank",
      }),
  })
  .strict();
export type HealthCheckConfig = z.infer<typeof HealthCheckConfigSchema>;

export const AntiPatternConfigSchema = z
  .object({
    mode: z.enum(["off", "warn", "error"]).optional(),
  })
  .strict();

export const SecretScanConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    allowPaths: z.array(z.string().min(1)).optional(),
    allowPatterns: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const ScopeGuardConfigSchema = z
  .object({
    allowPaths: z.array(z.string().min(1)).optional(),
    maxFiles: z.number().int().positive().optional(),
  })
  .strict();

export const ProjectConfigSchema = z
  .object({
    commitCmd: z.array(z.string().min(1)).min(1).optional(),
    fixCmd: z.array(z.string().min(1)).min(1).optional(),
    quickCmd: z.array(z.string().min(1)).min(1).optional(),
    fullCmd: z.array(z.string().min(1)).min(1).optional(),
    healthCmds: z
      .array(HealthCheckConfigSchema)
      .min(1)
      .max(10)
      .superRefine((items, ctx) => {
        const seen = new Set<string>();
        for (let i = 0; i < items.length; i++) {
          const name = items[i]!.name;
          if (seen.has(name)) {
            ctx.addIssue({
              code: "custom",
              path: [i, "name"],
              message: `duplicate healthCmds name: ${name}`,
            });
          }
          seen.add(name);
        }
      })
      .optional(),
    allowFile: z.string().min(1).optional(),
    targetBranches: z.array(z.string().trim().min(1)).min(1).optional(),
    antiPatterns: AntiPatternConfigSchema.optional(),
    secretScan: SecretScanConfigSchema.optional(),
    scopeGuard: ScopeGuardConfigSchema.optional(),
  })
  .strict();

export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

export class ConfigSchemaError extends Error {
  constructor(
    public readonly source: string,
    public readonly issues: string[],
  ) {
    super(`invalid schema (${source}: ${issues.join("; ")})`);
    this.name = "ConfigSchemaError";
  }
}

function formatConfigZodIssues(err: z.ZodError): string[] {
  return err.issues.slice(0, 5).map((issue) => {
    if (
      issue.code === "unrecognized_keys" &&
      "keys" in issue &&
      Array.isArray(issue.keys)
    ) {
      return `unrecognized key(s): ${issue.keys.join(", ")}`;
    }
    const loc = issue.path.length > 0 ? issue.path.join(".") : "root";
    return `${loc}: ${issue.message}`;
  });
}

function parseProjectConfigText(
  raw: string,
  schema: z.ZodType<ProjectConfig>,
  source: string,
): ProjectConfig {
  const parsed = JSON.parse(raw);
  const res = schema.safeParse(parsed);
  if (!res.success) {
    throw new ConfigSchemaError(source, formatConfigZodIssues(res.error));
  }
  return res.data;
}

export function loadProjectConfig(cwd: string): ProjectConfig | null {
  const repoRoot = resolveGitRepoRoot(cwd);
  const candidates =
    repoRoot && path.resolve(repoRoot) !== path.resolve(cwd)
      ? [
          path.join(repoRoot, ".devnorm", "config.json"),
          path.join(cwd, ".devnorm", "config.json"),
        ]
      : [path.join(cwd, ".devnorm", "config.json")];
  for (const cfgPath of candidates) {
    if (existsSync(cfgPath)) {
      return parseProjectConfigText(
        readFileSync(cfgPath, "utf8"),
        ProjectConfigSchema,
        ".devnorm/config.json",
      );
    }
  }
  return null;
}

function readGitObjectText(cwd: string, spec: string): string | null {
  const res = git(["show", spec], { cwd });
  return res.code === 0 ? res.stdout : null;
}

const HistoricalProjectConfigSchema = z.object(ProjectConfigSchema.shape);

export function loadProjectConfigFromGitObject(
  cwd: string,
  spec: string,
): ProjectConfig | null {
  const raw = readGitObjectText(cwd, spec);
  if (raw === null) return null;
  return parseProjectConfigText(raw, ProjectConfigSchema, spec);
}

/** Parses historical HEAD/base/remote configs while ignoring retired v1 keys. */
export function loadHistoricalProjectConfigFromGitObject(
  cwd: string,
  spec: string,
): ProjectConfig | null {
  const raw = readGitObjectText(cwd, spec);
  if (raw === null) return null;
  return parseProjectConfigText(raw, HistoricalProjectConfigSchema, spec);
}

export function commitPolicy(root: string, head = "HEAD") {
  const headCfg = head
    ? loadHistoricalProjectConfigFromGitObject(
        root,
        head + ":.devnorm/config.json",
      )
    : null;
  const indexCfg = loadProjectConfigFromGitObject(
    root,
    ":.devnorm/config.json",
  );
  return { headCfg, indexCfg, policy: headCfg ?? indexCfg };
}

export function rangePolicy(root: string, base: string, head: string) {
  return (
    loadHistoricalProjectConfigFromGitObject(
      root,
      base + ":.devnorm/config.json",
    ) ?? loadProjectConfigFromGitObject(root, head + ":.devnorm/config.json")
  );
}

function guardFailures(
  guard: ReturnType<typeof runGitTestGuard>,
  details = false,
): string[] {
  const failures = [
    ...guard.pending.map(
      (p) => "test-guard(pending): " + p.file + " " + p.site + " " + p.detail,
    ),
    ...guard.violations.map(
      (v) =>
        `test-guard(${v.rule}): ${v.file}` + (details ? " - " + v.detail : ""),
    ),
  ];
  for (const s of guard.secretFindings) {
    failures.push(
      `secret-scan(${s.rule}): ${s.file}:${s.line} - ${s.matchPreview}`,
    );
  }
  for (const sc of guard.scopeViolations) {
    failures.push(`scope-guard(${sc.rule}): ${sc.detail}`);
  }
  for (const ap of guard.antiPatterns) {
    if (ap.severity === "error") {
      failures.push(
        `anti-pattern(${ap.rule}): ${ap.file}:${ap.line} - ${ap.detail}`,
      );
    }
  }
  return failures;
}

function runCmdInDir(cmd: string[], cwd: string) {
  const { DEVNORM_TRUSTED_FULL_SHA256: _, ...env } = process.env;
  const { detail, ...result } = runCheckedStep(
    "isolated " + cmd[0],
    cmd,
    cwd,
    env,
  );
  return { ...result, stderr: detail };
}

export function materializeTreeIsolated(
  repoDir: string,
  treeSha: string,
): string {
  const repoRoot = resolveGitRepoRoot(repoDir) ?? repoDir;
  const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-iso-"));
  try {
    const tarBuf = gitBuffer(["archive", "--format=tar", treeSha], {
      cwd: repoRoot,
    });
    const untar = spawnSync("tar", ["-xf", "-", "-C", tmp], {
      input: tarBuf,
      encoding: "utf8",
    });
    if ((untar.status ?? 1) !== 0) {
      throw new Error(
        `tar extract failed for tree ${treeSha}: ${untar.stderr}`,
      );
    }
    const srcNm = path.join(repoRoot, "node_modules");
    const dstNm = path.join(tmp, "node_modules");
    if (existsSync(srcNm) && !existsSync(dstNm)) {
      const cloned =
        process.platform === "darwin" &&
        spawnSync("cp", ["-cR", srcNm, dstNm]).status === 0;
      if (!cloned) {
        if (existsSync(dstNm)) {
          rmSync(dstNm, { recursive: true, force: true });
        }
        symlinkSync(srcNm, dstNm);
      }
    }
    return tmp;
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

export function commitInputError(error: unknown) {
  if (error instanceof SyntaxError) return "invalid JSON";
  if (error instanceof ConfigSchemaError || error instanceof z.ZodError)
    return "invalid schema";
  if (error instanceof Error && "code" in error) {
    const code = error.code;
    if (code === "EACCES" || code === "EPERM") return "access denied";
    if (code === "ENOENT" || code === "EISDIR") return "file unavailable";
  }
  return "cannot read or verify input";
}

function commitGuardReceipt(report: ReturnType<typeof runGitTestGuard>) {
  const {
    discovery,
    pending,
    violations,
    antiPatterns,
    secretFindings,
    scopeViolations,
    exceptionChecks,
    externalApprovalSources,
    ...summary
  } = report;
  const { unguarded, runnerConfigs } = discovery;
  return {
    ...summary,
    ...(pending.length && { pending }),
    ...(violations.length && { violations }),
    ...(antiPatterns.length && { antiPatterns }),
    ...(secretFindings.length && { secretFindings }),
    ...(scopeViolations.length && { scopeViolations }),
    ...(unguarded.length || runnerConfigs.length
      ? { discovery: { unguarded, runnerConfigs } }
      : {}),
    exceptionChecks: exceptionChecks?.map(({ reviewRef, ...check }) => ({
      ...check,
      ...(reviewRef && { reviewRef: { sha256: reviewRef.sha256 } }),
    })),
    externalApprovalSources: externalApprovalSources?.map(
      ({ kind, sha256 }) => ({ kind, sha256 }),
    ),
  };
}

export function gateCommit(opts: {
  cwd: string;
  target?: boolean | undefined;
}) {
  const repoRoot = resolveGitRepoRoot(opts.cwd) ?? opts.cwd;
  const head = git(["rev-parse", "--verify", "HEAD"], {
    cwd: repoRoot,
  }).stdout.trim();
  const { headCfg, indexCfg, policy } = commitPolicy(repoRoot, head);
  const worktreeCfg = loadProjectConfig(repoRoot);
  const cfg = policy ?? worktreeCfg;
  const targets = new Set([
    ...(headCfg?.targetBranches ?? []),
    ...(indexCfg?.targetBranches ?? []),
    ...(!policy ? (cfg?.targetBranches ?? []) : []),
  ]);
  const stagedTree = getStagedTree(opts.cwd);
  const fail: string[] = [];
  let guard: ReturnType<typeof commitGuardReceipt> | { verdict: "error" };
  try {
    const report = runGitTestGuard({
      cwd: opts.cwd,
      mode: "staged",
      allowFile: policy?.allowFile,
      antiPatterns: policy?.antiPatterns,
      secretScan: policy?.secretScan,
      scopeGuard: policy?.scopeGuard,
    });
    guard = commitGuardReceipt(report);
    fail.push(...guardFailures(report, true));
  } catch (e) {
    guard = { verdict: "error" };
    fail.push("test-guard: " + commitInputError(e));
  }
  const uncovered: string[] = [];

  const branchRes = git(["symbolic-ref", "--short", "HEAD"], { cwd: opts.cwd });
  const branch = branchRes.code === 0 ? branchRes.stdout.trim() : null;
  const isTargetBranch =
    Boolean(opts.target) || Boolean(branch && targets.has(branch));

  let activeCmd: string[] | undefined;
  let activeLabel: "fullCmd" | "commitCmd" | "quickCmd" | null = null;
  if (isTargetBranch) {
    activeCmd = headCfg?.fullCmd ?? indexCfg?.fullCmd ?? cfg?.fullCmd;
    if (!headCfg && !indexCfg)
      fail.push(
        "target-policy-not-staged: git add .devnorm/config.json before committing",
      );
    activeLabel = activeCmd ? "fullCmd" : null;
    if (!activeCmd) {
      fail.push(
        "missing-fullCmd: direct commit on integration target requires registered fullCmd in .devnorm/config.json",
      );
    }
  } else {
    activeCmd = cfg?.commitCmd ?? cfg?.quickCmd;
    activeLabel = cfg?.commitCmd
      ? "commitCmd"
      : cfg?.quickCmd
        ? "quickCmd"
        : null;
    if (
      branch &&
      (branch === "main" || branch === "master") &&
      !cfg?.targetBranches
    ) {
      uncovered.push(
        "target-branch-commit-fullCmd-not-configured: set targetBranches in .devnorm/config.json or pass --target",
      );
    }
  }

  let quickExit: number | null = null;
  let fixHint: string | null = null;
  let checkStatus: "not_run" | "passed" | "failed" | "interrupted" = "not_run";
  if (!activeCmd && !isTargetBranch) {
    uncovered.push(
      cfg
        ? "commitCmd/quickCmd (not configured in .devnorm/config.json)"
        : "commitCmd/quickCmd (missing .devnorm/config.json)",
    );
  }
  let stage = "materialize";
  try {
    if (activeCmd && guard.verdict === "pass") {
      const isoDir = materializeTreeIsolated(opts.cwd, stagedTree);
      try {
        stage = "check";
        const r =
          activeLabel === "fullCmd"
            ? withWaitProgress("commit checks", () =>
                runCmdInDir(activeCmd, isoDir),
              )
            : runCmdInDir(activeCmd, isoDir);
        checkStatus = r.status ?? (r.exit === 0 ? "passed" : "failed");
        quickExit = r.status ? r.processExit : r.exit;
        if (r.exit !== 0) {
          fail.push(
            `${activeLabel} ${r.status ?? "exit=" + r.exit}: ${r.stderr}`,
          );
          if (cfg?.fixCmd) fixHint = cfg.fixCmd.join(" ");
        }
        stage = "cleanup";
      } finally {
        rmSync(isoDir, { recursive: true, force: true });
      }
    }
  } catch (e) {
    fail.push(`${stage}: ${String(e)}`);
  }

  return {
    ok: fail.length === 0,
    gate: "commit",
    guard,
    branch,
    isTargetBranch,
    policy: {
      source: headCfg ? "HEAD" : "index",
      base: head || null,
      targets: [...targets],
    },
    stagedTree,
    checkKind: activeLabel,
    checkStatus,
    quickExit,
    fixHint,
    fail,
    uncovered,
  };
}

export function gateIntegrate(opts: {
  cwd: string;
  base: string;
  candidateSha?: string | undefined;
}) {
  const repoRoot = resolveGitRepoRoot(opts.cwd) ?? opts.cwd;
  const baseSha = gitOrThrow(
    ["rev-parse", "--verify", `${opts.base}^{commit}`],
    { cwd: opts.cwd },
  ).trim();
  const headSha = opts.candidateSha ?? getHeadCommit(opts.cwd);
  const mergeTree = mergeTreeFor(repoRoot, baseSha, headSha);
  if ("error" in mergeTree) {
    return {
      ok: false,
      gate: "integrate",
      baseSha,
      headSha,
      fail: [mergeTree.error],
      fullCheck: { status: "not_run" },
      uncovered: [],
    };
  }
  const combinedTree = mergeTree.tree;
  const cfg = rangePolicy(repoRoot, baseSha, combinedTree);

  const guard = runGitTestGuard({
    cwd: opts.cwd,
    mode: "range",
    base: baseSha,
    head: combinedTree,
    allowFile: cfg?.allowFile,
    antiPatterns: cfg?.antiPatterns,
    secretScan: cfg?.secretScan,
    scopeGuard: cfg?.scopeGuard,
  });

  const fail: string[] = [];
  const uncovered: string[] = [];
  let fixHint: string | null = null;

  const headCfgRaw = readGitObjectText(repoRoot, "HEAD:.devnorm/config.json");
  const wtCfgPath = path.join(repoRoot, ".devnorm", "config.json");
  const wtCfgRaw = existsSync(wtCfgPath)
    ? readFileSync(wtCfgPath, "utf8")
    : null;
  if (!opts.candidateSha && headCfgRaw !== null && wtCfgRaw !== headCfgRaw) {
    fail.push(
      "unstaged-devnorm-config-drift: working-tree .devnorm/config.json differs from HEAD",
    );
    if (cfg?.fixCmd) fixHint = cfg.fixCmd.join(" ");
  }

  fail.push(...guardFailures(guard, true));

  let verification:
    | { status: string; elapsedMs: number; exit: number | null }
    | { status: "not_run" } = { status: "not_run" };
  if (!cfg?.fullCmd) {
    fail.push(
      "missing-fullCmd: target integration requires registered fullCmd in .devnorm/config.json",
    );
  } else if (fail.length === 0) {
    const isoDir = materializeTreeIsolated(opts.cwd, combinedTree);
    try {
      const cmd = cfg.fullCmd;
      const t0 = performance.now();
      const r = withWaitProgress("integration checks", () =>
        runCmdInDir(cmd, isoDir),
      );
      const elapsedMs = Math.round(performance.now() - t0);
      verification = {
        status: r.status ?? (r.exit === 0 ? "passed" : "failed"),
        elapsedMs,
        exit: r.status ? r.processExit : r.exit,
      };
      if (r.exit !== 0) {
        fail.push(`fullCmd exit=${r.exit}: ${r.stderr}`);
        if (cfg.fixCmd) fixHint = cfg.fixCmd.join(" ");
      }
    } finally {
      rmSync(isoDir, { recursive: true, force: true });
    }
  }

  return {
    ok: fail.length === 0,
    gate: "integrate",
    baseSha,
    headSha,
    combinedTree,
    guard: commitGuardReceipt(guard),
    fullCheck: verification,
    fixHint,
    fail,
    uncovered,
  };
}

export function gatePush(opts: {
  cwd: string;
  remote?: string | undefined;
  readbackRef?: string | undefined;
  expectedSha?: string | undefined;
  prePush?: boolean | undefined;
  prePushStdin?: string | undefined;
}) {
  const remote = opts.remote ?? "origin";
  if (
    Boolean(opts.readbackRef) !== Boolean(opts.expectedSha) ||
    (opts.prePush && (opts.expectedSha || opts.readbackRef))
  )
    return {
      ok: false,
      gate: "push",
      fail: ["pair --readback-ref with --expected-sha after push"],
    };

  const fullChecks: {
    ref: string;
    status: "executed" | "not_run";
    reason?: "preflight-failed" | "full-check-failed";
    elapsedMs: number;
    exit: number | null;
  }[] = [];

  if (opts.prePush) {
    let rawLines = opts.prePushStdin;
    if (rawLines === undefined) {
      if (process.stdin.isTTY) {
        return {
          ok: false,
          gate: "push",
          fail: ["pre-push-requires-stdin-refs"],
        };
      }
      rawLines = readFileSync(0, "utf8");
    }
    const repoRoot = resolveGitRepoRoot(opts.cwd) ?? opts.cwd;
    const headCfgFallback = loadHistoricalProjectConfigFromGitObject(
      repoRoot,
      "HEAD:.devnorm/config.json",
    );
    const targetFail: string[] = [];
    const targetUncovered: string[] = [];
    const pending: {
      index: number;
      sha: string;
      cmd: string[];
    }[] = [];

    for (const line of rawLines.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 4) {
        targetFail.push(`invalid-pre-push-line:${trimmed}`);
        continue;
      }
      const localSha = parts[1]!;
      const remoteRef = parts[2]!;
      const remoteSha = parts[3]!;
      if (!remoteRef.startsWith("refs/heads/")) continue;
      const remoteBranch = remoteRef.slice("refs/heads/".length);

      const remoteShaIsZero = /^0+$/.test(remoteSha);
      const localShaIsZero = /^0+$/.test(localSha);
      const remoteExistsLocally =
        !remoteShaIsZero &&
        git(["cat-file", "-e", `${remoteSha}^{commit}`], { cwd: repoRoot })
          .code === 0;

      const remoteCfg = remoteExistsLocally
        ? loadHistoricalProjectConfigFromGitObject(
            repoRoot,
            `${remoteSha}:.devnorm/config.json`,
          )
        : null;
      const localCfg = !localShaIsZero
        ? loadProjectConfigFromGitObject(
            repoRoot,
            `${localSha}:.devnorm/config.json`,
          )
        : null;

      const targetBranches = Array.from(
        new Set([
          ...(remoteCfg?.targetBranches ?? []),
          ...(localCfg?.targetBranches ?? []),
          ...(!remoteCfg && !localCfg
            ? (headCfgFallback?.targetBranches ?? [])
            : []),
        ]),
      );
      const missingBase = !remoteShaIsZero && !remoteExistsLocally;
      if (!missingBase && !targetBranches.includes(remoteBranch)) continue;

      const index = fullChecks.length;
      fullChecks.push({
        ref: remoteRef,
        status: "not_run",
        reason: "preflight-failed",
        elapsedMs: 0,
        exit: null,
      });
      if (missingBase) {
        targetFail.push(
          "missing-remote-base-object:" + remoteSha + " (fetch remote history)",
        );
        continue;
      }
      const effectiveCfg = remoteCfg ?? localCfg ?? headCfgFallback;
      const effectiveFullCmd = effectiveCfg?.fullCmd;
      const effectiveAllowFile = effectiveCfg?.allowFile;

      if (localShaIsZero) {
        targetFail.push(`cannot-delete-target-branch:${remoteRef}`);
        continue;
      }

      if (!remoteShaIsZero) {
        const guard = runGitTestGuard({
          cwd: repoRoot,
          mode: "range",
          base: remoteSha,
          head: localSha,
          allowFile: effectiveAllowFile,
          antiPatterns: effectiveCfg?.antiPatterns,
          secretScan: effectiveCfg?.secretScan,
          scopeGuard: effectiveCfg?.scopeGuard,
        });
        targetFail.push(...guardFailures(guard, true));
      } else {
        targetUncovered.push(
          `new-target-branch-without-remote-base:${remoteRef}`,
        );
      }

      if (!effectiveFullCmd) {
        targetFail.push(
          `missing-fullCmd-for-target-push:${remoteRef} (configure fullCmd in .devnorm/config.json)`,
        );
        continue;
      }
      pending.push({ index, sha: localSha, cmd: effectiveFullCmd });
    }

    for (const { index, sha, cmd } of pending) {
      if (targetFail.length) break;
      const remoteRef = fullChecks[index]!.ref;
      const isoDir = materializeTreeIsolated(repoRoot, sha);
      try {
        const started = performance.now();
        const r = withWaitProgress("pre-push checks", () =>
          runCmdInDir(cmd, isoDir),
        );
        fullChecks[index] = {
          ref: remoteRef,
          status: "executed",
          elapsedMs: Math.round(performance.now() - started),
          exit: r.exit,
        };
        if (r.exit !== 0) {
          targetFail.push(
            `target-push-fullCmd-failed(${remoteRef}) exit=${r.exit}: ${r.stderr}`,
          );
          for (const check of fullChecks.slice(index + 1))
            check.reason = "full-check-failed";
        }
      } finally {
        rmSync(isoDir, { recursive: true, force: true });
      }
    }

    if (targetFail.length > 0) {
      return {
        ok: false,
        gate: "push",
        remote,
        fullChecks,
        fail: targetFail,
        uncovered: targetUncovered,
      };
    }
    if (targetUncovered.length > 0 && !opts.readbackRef) {
      return {
        ok: true,
        gate: "push",
        remote,
        fullChecks,
        readback: "not_requested",
        uncovered: targetUncovered,
      };
    }
  }

  if (opts.readbackRef) {
    const plain = opts.readbackRef.replace(/\^\{\}$/, "");
    if (
      !/^[a-f0-9]{40}$/.test(opts.expectedSha ?? "") ||
      !/^refs\/(heads|tags)\//.test(plain) ||
      (opts.readbackRef !== plain && !plain.startsWith("refs/tags/")) ||
      git(["check-ref-format", plain], { cwd: opts.cwd }).code !== 0
    )
      return { ok: false, gate: "push", fail: ["invalid-readback-ref-or-sha"] };
    const pushTarget = resolvePushRemoteUrl(opts.cwd, remote);
    if (!pushTarget.ok) {
      return {
        ok: false,
        gate: "push",
        status:
          pushTarget.error === "multiple-push-urls-unsupported"
            ? "rejected"
            : "unknown",
        remote,
        fail: [pushTarget.error],
      };
    }
    const ls = git(["ls-remote", pushTarget.url, opts.readbackRef], {
      cwd: opts.cwd,
    });
    if (ls.code !== 0) {
      return {
        ok: false,
        gate: "push",
        status: "unknown",
        fail: ["ls-remote failed: inspect the configured push destination"],
      };
    }
    const lines = ls.stdout
      .trim()
      .split("\n")
      .map((l) => l.split("\t"))
      .filter(([, name]) => name === opts.readbackRef);
    const actualSha = lines.length === 1 ? lines[0]![0] : "";
    const matched = actualSha === opts.expectedSha;
    return {
      ok: matched,
      gate: "push",
      status: matched ? "confirmed" : "mismatch",
      remote,
      readback: matched ? "confirmed" : "mismatch",
      ref: opts.readbackRef,
      actualSha,
      expectedSha: opts.expectedSha ?? null,
    };
  }
  return {
    ok: true,
    gate: "push",
    remote,
    ...(fullChecks.length && { fullChecks }),
    readback: "not_requested",
  };
}

export function mergeTreeFor(cwd: string, base: string, head: string) {
  return mergeTreeResult(
    git(["merge-tree", "--write-tree", base, head], { cwd }),
  );
}

export function mergeTreeResult(result: ReturnType<typeof git>) {
  const { code, stdout, stderr } = result;
  const tree = stdout.trim().split("\n")[0]!;
  if (code === 0 && /^[a-f0-9]{40}$/.test(tree)) return { tree };
  const detail = (stderr.trim() || stdout.trim() || "missing tree").slice(
    0,
    512,
  );
  return {
    error:
      code === 1
        ? "merge-conflict: " + detail
        : `git merge-tree --write-tree exit=${code}: ${detail}`,
  };
}
