import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { git } from "../shared/git.ts";
import { ProjectConfigSchema, type ProjectConfig } from "./gates.ts";

const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_CHECK_BUFFER = 4 * 1024 * 1024;
const DEFAULT_HEALTH_TIMEOUT_MS = 60_000;

export interface HealthRunCheckResult {
  name: string;
  cmd: string[];
  ok: boolean;
  exit: number | null;
  notRun: boolean;
  timedOut: boolean;
  elapsedMs: number;
  outputPreview: string;
}

export interface HealthRunReport {
  ok: true;
  generatedAt: string;
  repoRoot: string;
  status: "passed" | "partial" | "failed" | "not_run";
  timeoutMs: number;
  totalChecks: number;
  passedCount: number;
  failedCount: number;
  notRunCount: number;
  results: HealthRunCheckResult[];
  uncovered: string[];
}

function validateDirectory(cwd: string): string | null {
  if (!cwd || !cwd.trim()) return null;
  const resolved = path.resolve(cwd);
  try {
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) return null;
    return resolved;
  } catch {
    return null;
  }
}

function isPathInside(rootReal: string, targetReal: string): boolean {
  const rel = path.relative(rootReal, targetReal);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function readConfinedConfigText(
  repoRoot: string,
):
  | { present: false }
  | { present: true; text: string }
  | { present: true; error: string } {
  const cfgPath = path.join(repoRoot, ".devnorm", "config.json");
  try {
    lstatSync(cfgPath);
  } catch {
    return { present: false };
  }
  try {
    const lst = lstatSync(cfgPath);
    if (lst.isDirectory()) {
      return {
        present: true,
        error: "invalid-project-config:unsafe-or-oversized-file",
      };
    }
    const realRoot = realpathSync(repoRoot);
    const realTarget = realpathSync(cfgPath);
    if (realTarget !== realRoot && !isPathInside(realRoot, realTarget)) {
      return {
        present: true,
        error: "invalid-project-config:unsafe-or-oversized-file",
      };
    }
    const st = statSync(realTarget);
    if (!st.isFile() || st.size > MAX_CONFIG_BYTES) {
      return {
        present: true,
        error: "invalid-project-config:unsafe-or-oversized-file",
      };
    }
    return { present: true, text: readFileSync(realTarget, "utf8") };
  } catch {
    return {
      present: true,
      error: "invalid-project-config:unsafe-or-oversized-file",
    };
  }
}

export function renderHealthRunMarkdown(r: HealthRunReport): string {
  const lines: string[] = [];
  lines.push("# DevNorm Periodic Health Check Run");
  lines.push("");
  lines.push(`- **Generated**: ${r.generatedAt}`);
  lines.push(`- **Repo Root**: \`${r.repoRoot}\``);
  lines.push(
    `- **Status**: \`${r.status}\` (passed=${r.passedCount}, failed=${r.failedCount}, not_run=${r.notRunCount}, total=${r.totalChecks})`,
  );
  lines.push("");
  lines.push("## Check Results");
  if (r.results.length === 0) {
    lines.push("- (no healthCmds executed)");
  } else {
    for (const c of r.results) {
      const tag = c.notRun
        ? "NOT_RUN"
        : c.timedOut
          ? "TIMEOUT"
          : c.ok
            ? "PASS"
            : `FAIL(exit=${c.exit})`;
      lines.push(
        `- **${c.name}**: \`${tag}\` (${c.elapsedMs}ms) — \`${c.cmd.join(" ")}\``,
      );
      if (c.outputPreview) {
        lines.push(`  - ${c.outputPreview.replace(/\s+/g, " ").slice(0, 200)}`);
      }
    }
  }
  lines.push("");
  lines.push("## Uncovered / Not Run");
  if (r.uncovered.length === 0) {
    lines.push("- (none)");
  } else {
    for (const u of r.uncovered) lines.push(`- ${u}`);
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * `dn health run`: strictly read-only execution of registered `.devnorm/config.json` `healthCmds`.
 */
export function runHealthChecks(opts: {
  cwd: string;
  timeoutMs?: number | undefined;
  format?: "json" | "md" | undefined;
}):
  | {
      ok: true;
      format: "json" | "md";
      report: HealthRunReport;
      markdown: string;
    }
  | { ok: false; error: string } {
  const format = opts.format ?? "json";
  const timeoutMs = opts.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    return { ok: false, error: "invalid-timeout-ms: positive integer >= 1" };
  }
  const validCwd = validateDirectory(opts.cwd);
  if (!validCwd) {
    return { ok: false, error: `invalid-cwd:${opts.cwd}` };
  }
  const realCwd = realpathSync(validCwd);
  const top = git(["rev-parse", "--show-toplevel"], { cwd: realCwd });
  const repoRoot =
    top.code === 0 && top.stdout.trim()
      ? realpathSync(path.resolve(top.stdout.trim()))
      : realCwd;

  const cfgRead = readConfinedConfigText(repoRoot);
  if (cfgRead.present && "error" in cfgRead) {
    return { ok: false, error: cfgRead.error };
  }

  let parsedCfg: ProjectConfig | null = null;
  if (cfgRead.present) {
    try {
      parsedCfg = ProjectConfigSchema.parse(JSON.parse(cfgRead.text));
    } catch (err) {
      return {
        ok: false,
        error: `invalid-project-config:${String(err).slice(0, 200)}`,
      };
    }
  }

  const healthCmds = parsedCfg?.healthCmds ?? [];
  if (healthCmds.length === 0) {
    const report: HealthRunReport = {
      ok: true,
      generatedAt: new Date().toISOString(),
      repoRoot,
      status: "not_run",
      timeoutMs,
      totalChecks: 0,
      passedCount: 0,
      failedCount: 0,
      notRunCount: 0,
      results: [],
      uncovered: ["healthCmds-not-configured-in-.devnorm/config.json"],
    };
    return {
      ok: true,
      format,
      report,
      markdown: renderHealthRunMarkdown(report),
    };
  }

  const results: HealthRunCheckResult[] = [];
  const uncovered: string[] = [];
  for (const item of healthCmds) {
    const t0 = performance.now();
    const res = spawnSync(item.cmd[0]!, item.cmd.slice(1), {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
      maxBuffer: MAX_CHECK_BUFFER,
    });
    const elapsedMs = Math.round(performance.now() - t0);
    const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
    const timedOut = errCode === "ETIMEDOUT";
    const notRun = errCode === "ENOENT" || errCode === "EACCES";
    const exit = res.status;
    const ok = !timedOut && !res.error && exit === 0;
    const outputPreview = (
      res.stderr ||
      res.stdout ||
      (res.error ? String(res.error) : "")
    )
      .trim()
      .slice(0, 300);

    if (notRun) {
      uncovered.push(`not-run:${item.name} (${errCode})`);
    }
    results.push({
      name: item.name,
      cmd: item.cmd,
      ok,
      exit,
      notRun,
      timedOut,
      elapsedMs,
      outputPreview,
    });
  }

  const passedCount = results.filter((r) => r.ok).length;
  const notRunCount = results.filter((r) => r.notRun).length;
  const failedCount = results.filter((r) => !r.ok && !r.notRun).length;
  const status: HealthRunReport["status"] =
    failedCount > 0
      ? "failed"
      : notRunCount === results.length
        ? "not_run"
        : notRunCount > 0
          ? "partial"
          : "passed";

  const report: HealthRunReport = {
    ok: true,
    generatedAt: new Date().toISOString(),
    repoRoot,
    status,
    timeoutMs,
    totalChecks: results.length,
    passedCount,
    failedCount,
    notRunCount,
    results,
    uncovered,
  };
  return {
    ok: true,
    format,
    report,
    markdown: renderHealthRunMarkdown(report),
  };
}
