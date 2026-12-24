import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { version as sourceVersion } from "../../package.json";
import { runGitTestGuard } from "../guard/test-guard.ts";
import { sha256File } from "../shared/hash.ts";
import { getSpecIr } from "../spec/rules.ts";
import { auditProject } from "./audit.ts";
import capabilities from "./capabilities.json";
import { draftFeedback, feedbackMarkdown } from "./feedback.ts";
import {
  ConfigSchemaError,
  commitInputError,
  commitPolicy,
  gateCommit,
  gateIntegrate,
  gatePush,
  loadProjectConfig,
  rangePolicy,
} from "./gates.ts";
import { runHealthChecks } from "./health.ts";
import { initProjectHarness } from "./init.ts";
import { getOpStatus, OpStatusSchema, recordOp, type OpStatus } from "./op.ts";
import { cleanupReviewWorktree, prepReviewWorktree } from "./review-prep.ts";
import { evaluateRouteStrict } from "./route.ts";
import { runDnVerify, type VerifyMode } from "./verify.ts";

const specIr = getSpecIr();

declare const __DEVNORM_VERSION__: string | undefined;
declare const __DEVNORM_BUILD__: Record<string, unknown> | undefined;
const VERSION =
  typeof __DEVNORM_VERSION__ !== "undefined"
    ? __DEVNORM_VERSION__
    : sourceVersion;

const DN_TOP_USAGE =
  "usage: dn <capabilities|init|audit|route|explain|guard|verify|review|gate|op|health> [--help] [--version]";

function parseFlags(args: string[]): {
  positional: string[];
  flags: Record<string, string | boolean>;
  unknownShortFlag?: string | undefined;
  helpRequested: boolean;
} {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let unknownShortFlag: string | undefined;
  let helpRequested = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--help" || a === "-h") {
      helpRequested = true;
      continue;
    }
    if (a.startsWith("--")) {
      const eqIdx = a.indexOf("=");
      const key = a.slice(2, eqIdx < 0 ? undefined : eqIdx);
      if (Object.hasOwn(flags, key)) {
        emit({ ok: false, error: `duplicate-flag:--${key}` }, 2);
      }
      if (eqIdx >= 0) {
        flags[key] = a.slice(eqIdx + 1);
      } else {
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a.startsWith("-") && a.length > 1) {
      unknownShortFlag = unknownShortFlag ?? a;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags, unknownShortFlag, helpRequested };
}

function assertAllowedFlags(
  flags: Record<string, string | boolean>,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(flags)) {
    if (!allowed.has(key)) {
      emit({ ok: false, error: `unknown-flag:--${key}` }, 2);
    }
  }
}

function assertMaxPositional(positional: string[], max: number): void {
  if (positional.length > max) {
    emit(
      { ok: false, error: `unexpected-positional-arg:${positional[max]}` },
      2,
    );
  }
}

function optStrFlag(
  flags: Record<string, string | boolean>,
  key: string,
): string | undefined {
  const v = flags[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string") {
    emit({ ok: false, error: `missing-value:--${key}` }, 2);
  }
  if (!v.trim()) {
    emit({ ok: false, error: `empty-value:--${key}` }, 2);
  }
  return v;
}

function optBoolFlag(
  flags: Record<string, string | boolean>,
  key: string,
): boolean {
  const v = flags[key];
  if (v === undefined) return false;
  if (v !== true) {
    emit({ ok: false, error: `invalid-flag:--${key}-takes-no-value` }, 2);
  }
  return true;
}

function optNumFlag(
  flags: Record<string, string | boolean>,
  key: string,
  fallback: number,
): number {
  const raw = optStrFlag(flags, key);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    emit({ ok: false, error: `invalid-number:--${key}` }, 2);
  }
  return n;
}

class CliExit {
  constructor(public readonly code: number) {}
}

let activeCapture: { stdout: string[] } | null = null;

function writeRawAndExit(text: string, code = 0): never {
  if (activeCapture) {
    activeCapture.stdout.push(text);
    throw new CliExit(code);
  }
  process.stdout.write(text);
  process.exit(code);
}

export function emit(obj: unknown, exitCode?: number): never {
  const line = JSON.stringify(obj) + "\n";
  const ok =
    typeof obj === "object" && obj !== null && "ok" in obj
      ? Boolean((obj as { ok: unknown }).ok)
      : true;
  const code = exitCode ?? (ok ? 0 : 1);
  if (activeCapture) {
    activeCapture.stdout.push(line);
    throw new CliExit(code);
  }
  console.log(JSON.stringify(obj));
  process.exit(code);
}

export function dispatch(argv: string[], defaultCwd: string): void {
  const { positional, flags, unknownShortFlag, helpRequested } =
    parseFlags(argv);
  if (helpRequested) {
    const first = positional[0];
    if (first === "route") {
      emit({
        ok: true,
        usage:
          "dn route --task SUMMARY [facts] [--diff-base REF] [--area debug,incident,verify-design] [--direct] [--regression] [--failed-attempts N] [--production] [--cwd DIR]",
        facts:
          "--known|--unknown --reversible|--irreversible --bounded|--unbounded --contract|--no-contract --core-product|--no-core-product --guarantee|--no-guarantee",
      });
    }
    if (first === "verify") {
      emit({
        ok: true,
        usage:
          "dn verify [--cwd DIR] [--mode quick|full|commit] [--cmd CMD] [--base REF] [--format json|md] [--out PATH]",
      });
    }
    if (first === "review") {
      emit({
        ok: true,
        usage:
          "dn review prep [--cwd DIR] [--base REF] [--candidate REF] [--out DIR] [--cleanup PATH]",
      });
    }
    if (first === "op") {
      emit({
        ok: true,
        usage:
          "dn op record --id ID --action ACTION --target TARGET --status started|succeeded|failed|unknown [--key KEY] [--detail TEXT] [--cwd DIR] [--store DIR] | dn op status [--id ID] [--status started|succeeded|failed|unknown] [--cwd DIR] [--store DIR]",
      });
    }
    if (first === "health") {
      emit({
        ok: true,
        usage:
          "dn health run [--cwd DIR] [--timeout-ms N] [--format json|md] | dn health feedback [--type defect|practice] [--format md|json]",
      });
    }
    emit(
      {
        ok: true,
        usage: DN_TOP_USAGE,
        version: VERSION,
        operations: capabilities.operations,
      },
      0,
    );
  }
  if (unknownShortFlag) {
    emit({ ok: false, error: `unknown-flag:${unknownShortFlag}` }, 2);
  }
  if (flags.version !== undefined || positional[0] === "--version") {
    if (flags.version !== undefined && flags.version !== true) {
      emit({ ok: false, error: "invalid-flag:--version-takes-no-value" }, 2);
    }
    emit({ ok: true, version: VERSION });
  }
  const cwd = optStrFlag(flags, "cwd") ?? defaultCwd;
  const [cmd, sub] = positional;

  switch (cmd) {
    case "capabilities": {
      assertMaxPositional(positional, 1);
      assertAllowedFlags(flags, new Set(["json", "expect"]));
      optBoolFlag(flags, "json");
      const expected = optStrFlag(flags, "expect");
      const actual = {
        ...capabilities,
        version: VERSION,
        ...(typeof __DEVNORM_BUILD__ === "undefined"
          ? {
              buildKind: "source",
              sourceCommit: null,
              sourceTree: null,
              dirty: null,
              dnBinarySha256: null,
            }
          : {
              ...__DEVNORM_BUILD__,
              dnBinarySha256: sha256File(import.meta.path),
            }),
      };
      if (expected) {
        const nextAction =
          "Stop writes. Restore the complete trusted skill and its bin/dn.";
        let manifest: unknown;
        try {
          manifest = JSON.parse(readFileSync(expected, "utf8"));
        } catch {
          emit(
            { ok: false, error: "invalid-capability-manifest", nextAction },
            2,
          );
        }
        if (!isDeepStrictEqual(actual, manifest)) {
          emit({ ok: false, error: "capability-mismatch", nextAction }, 1);
        }
      }
      emit({ ok: true, ...actual });
    }
    case "init": {
      assertMaxPositional(positional, 1);
      assertAllowedFlags(
        flags,
        new Set([
          "cwd",
          "commit",
          "fix",
          "quick",
          "full",
          "allow",
          "target-branch",
          "dn-bin",
          "no-hooks",
          "update-config",
          "force-hooks",
          "force",
        ]),
      );
      const rawTargets = optStrFlag(flags, "target-branch");
      const targetBranches = rawTargets
        ? rawTargets
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      if (rawTargets && (!targetBranches || targetBranches.length === 0)) {
        emit({ ok: false, error: "empty-value:--target-branch" }, 2);
      }
      const noHooks = optBoolFlag(flags, "no-hooks");
      const updateConfig = optBoolFlag(flags, "update-config");
      const forceHooks = optBoolFlag(flags, "force-hooks");
      const force = optBoolFlag(flags, "force");
      const res = initProjectHarness({
        cwd,
        commitCmd: optStrFlag(flags, "commit"),
        fixCmd: optStrFlag(flags, "fix"),
        quickCmd: optStrFlag(flags, "quick"),
        fullCmd: optStrFlag(flags, "full"),
        allowFile: optStrFlag(flags, "allow"),
        targetBranches,
        dnBin: optStrFlag(flags, "dn-bin"),
        installHooks: !noHooks,
        updateConfig,
        forceHooks,
        force,
      });
      emit(res, res.ok ? 0 : 1);
    }
    case "audit": {
      assertMaxPositional(positional, 1);
      assertAllowedFlags(
        flags,
        new Set([
          "cwd",
          "format",
          "probe",
          "large-file-mb",
          "probe-timeout-ms",
        ]),
      );
      const format = (optStrFlag(flags, "format") ?? "json") as string;
      if (format !== "json" && format !== "md") {
        emit(
          { ok: false, error: `invalid-format:${format} (expected json|md)` },
          2,
        );
      }
      const res = auditProject({
        cwd,
        probe: optBoolFlag(flags, "probe"),
        largeFileMb: optNumFlag(flags, "large-file-mb", 5),
        probeTimeoutMs: optNumFlag(flags, "probe-timeout-ms", 60_000),
        format,
      });
      if (!res.ok) emit(res, 2);
      if (format === "md") writeRawAndExit(res.markdown, 0);
      emit(res.report, 0);
    }
    case "explain": {
      assertMaxPositional(positional, 2);
      assertAllowedFlags(flags, new Set());
      const target = sub ?? "";
      const rule = specIr.rules.find((r) => r.id === target);
      if (rule) {
        emit({
          ok: true,
          id: rule.id,
          version: rule.version,
          section: rule.sectionPath,
          summary: rule.en,
          applies: rule.appliesSummary,
          guards: rule.requiredGuards,
          cards: rule.cards,
        });
      }
      const matching = target
        ? specIr.rules.filter((r) => r.sectionPath.includes(target))
        : specIr.rules;
      if (matching.length > 0) {
        emit({
          ok: true,
          rules: matching.map((r) => ({
            id: r.id,
            section: r.sectionPath,
            applies: r.appliesSummary,
            cards: r.cards,
          })),
        });
      }
      emit({ ok: false, error: `unknown-rule-or-section:${target}` }, 2);
    }
    case "route": {
      assertMaxPositional(positional, 1);
      assertAllowedFlags(
        flags,
        new Set([
          "cwd",
          "task",
          "diff-base",
          "area",
          "direct",
          "regression",
          "failed-attempts",
          "production",
          "known",
          "unknown",
          "reversible",
          "irreversible",
          "bounded",
          "unbounded",
          "contract",
          "no-contract",
          "core-product",
          "no-core-product",
          "guarantee",
          "no-guarantee",
        ]),
      );
      const task = optStrFlag(flags, "task");
      if (!task) {
        emit({ ok: false, error: "missing-required-flag:--task" }, 2);
      }
      const boolPair = (
        posKey: string,
        negKey: string,
      ): boolean | undefined => {
        const p = optBoolFlag(flags, posKey);
        const n = optBoolFlag(flags, negKey);
        if (p && n) {
          emit(
            {
              ok: false,
              error: `conflicting-flags:--${posKey},--${negKey}`,
            },
            2,
          );
        }
        return p ? true : n ? false : undefined;
      };
      const rawAreas = optStrFlag(flags, "area");
      const areas = rawAreas
        ? rawAreas
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      const failedAttempts = optNumFlag(flags, "failed-attempts", 0);
      if (!Number.isInteger(failedAttempts) || failedAttempts < 0) {
        emit({ ok: false, error: "invalid-failed-attempts" }, 2);
      }
      const res = evaluateRouteStrict({
        task,
        cwd,
        diffBase: optStrFlag(flags, "diff-base"),
        areas,
        direct: optBoolFlag(flags, "direct"),
        regression: optBoolFlag(flags, "regression"),
        failedAttempts,
        production: optBoolFlag(flags, "production"),
        known: boolPair("known", "unknown"),
        reversible: boolPair("reversible", "irreversible"),
        bounded: boolPair("bounded", "unbounded"),
        contractChange: boolPair("contract", "no-contract"),
        coreProduct: boolPair("core-product", "no-core-product"),
        guaranteeChange: boolPair("guarantee", "no-guarantee"),
      });
      emit(res, res.ok ? 0 : res.error === "invalid-diff-base" ? 2 : 1);
    }
    case "guard": {
      if (sub !== "tests") {
        emit({ ok: false, error: "usage: dn guard tests [flags]" }, 2);
      }
      assertMaxPositional(positional, 2);
      assertAllowedFlags(
        flags,
        new Set([
          "cwd",
          "base",
          "head",
          "allow",
          "strict-antipatterns",
          "no-antipatterns",
          "no-secrets",
          "allow-paths",
          "max-files",
        ]),
      );
      const base = optStrFlag(flags, "base");
      const head = optStrFlag(flags, "head");
      const allowFile = optStrFlag(flags, "allow");
      const strictAp = optBoolFlag(flags, "strict-antipatterns");
      const noAp = optBoolFlag(flags, "no-antipatterns");
      const noSecrets = optBoolFlag(flags, "no-secrets");
      if (strictAp && noAp) {
        emit(
          {
            ok: false,
            error: "conflicting-flags:--strict-antipatterns,--no-antipatterns",
          },
          2,
        );
      }
      const rawAllowPaths = optStrFlag(flags, "allow-paths");
      const allowPaths = rawAllowPaths
        ? rawAllowPaths
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      const maxFilesRaw = optStrFlag(flags, "max-files");
      let maxFiles: number | undefined;
      if (maxFilesRaw !== undefined) {
        const n = Number(maxFilesRaw);
        if (!Number.isInteger(n) || n <= 0) {
          emit({ ok: false, error: "invalid-max-files" }, 2);
        }
        maxFiles = n;
      }
      try {
        const cfg = base
          ? rangePolicy(cwd, base, head ?? "HEAD")
          : commitPolicy(cwd, "HEAD").policy;
        const worktreeCfg = loadProjectConfig(cwd);
        const effCfg = cfg ?? worktreeCfg;
        const antiPatterns = strictAp
          ? { mode: "error" as const }
          : noAp
            ? { mode: "off" as const }
            : effCfg?.antiPatterns;
        const secretScan = noSecrets
          ? { ...effCfg?.secretScan, enabled: false }
          : effCfg?.secretScan;
        const scopeGuard =
          allowPaths !== undefined || maxFiles !== undefined
            ? {
                allowPaths: allowPaths ?? effCfg?.scopeGuard?.allowPaths,
                maxFiles: maxFiles ?? effCfg?.scopeGuard?.maxFiles,
              }
            : effCfg?.scopeGuard;
        const report = runGitTestGuard({
          cwd,
          mode: base ? "range" : "staged",
          base,
          head,
          allowFile: allowFile ?? cfg?.allowFile,
          antiPatterns,
          secretScan,
          scopeGuard,
        });
        emit(report, report.ok && report.verdict === "pass" ? 0 : 1);
      } catch (e) {
        if (e instanceof CliExit) throw e;
        emit(
          {
            ok: false,
            verdict: "error",
            error: commitInputError(e),
            ...(e instanceof ConfigSchemaError
              ? {
                  detail: `${e.source}: ${e.issues.join("; ")}`,
                  configSource: e.source,
                  configIssues: e.issues,
                }
              : {}),
          },
          1,
        );
      }
    }
    case "verify": {
      assertMaxPositional(positional, 1);
      assertAllowedFlags(
        flags,
        new Set(["cwd", "mode", "cmd", "base", "format", "out"]),
      );
      const rawMode = optStrFlag(flags, "mode") ?? "quick";
      if (rawMode !== "quick" && rawMode !== "full" && rawMode !== "commit") {
        emit(
          {
            ok: false,
            error: `invalid-mode:${rawMode} (expected quick|full|commit)`,
          },
          2,
        );
      }
      const format = optStrFlag(flags, "format") ?? "json";
      if (format !== "json" && format !== "md") {
        emit(
          { ok: false, error: `invalid-format:${format} (expected json|md)` },
          2,
        );
      }
      const res = runDnVerify({
        cwd,
        mode: rawMode as VerifyMode,
        cmd: optStrFlag(flags, "cmd"),
        base: optStrFlag(flags, "base"),
        format,
        out: optStrFlag(flags, "out"),
      });
      if (!res.ok) {
        emit({ ok: false, error: res.error }, res.exitCode ?? 1);
      }
      const exitCode = res.receipt.verdict === "pass" ? 0 : 1;
      if (format === "md") writeRawAndExit(res.markdown, exitCode);
      emit(res.receipt, exitCode);
    }
    case "review": {
      if (sub !== "prep") {
        emit({ ok: false, error: "usage: dn review prep [flags]" }, 2);
      }
      assertMaxPositional(positional, 2);
      assertAllowedFlags(
        flags,
        new Set(["cwd", "base", "candidate", "out", "cleanup"]),
      );
      const cleanup = optStrFlag(flags, "cleanup");
      if (cleanup) {
        if (flags.base || flags.candidate || flags.out) {
          emit(
            {
              ok: false,
              error:
                "conflicting-flags:--cleanup cannot be combined with prep flags",
            },
            2,
          );
        }
        const res = cleanupReviewWorktree({ cwd, targetPath: cleanup });
        if (!res.ok) emit({ ok: false, error: res.error }, res.exitCode);
        emit(res, 0);
      }
      const res = prepReviewWorktree({
        cwd,
        base: optStrFlag(flags, "base"),
        candidate: optStrFlag(flags, "candidate"),
        out: optStrFlag(flags, "out"),
      });
      if (!res.ok) emit({ ok: false, error: res.error }, res.exitCode);
      emit(res, 0);
    }
    case "gate": {
      assertMaxPositional(positional, 2);
      if (sub === "commit") {
        assertAllowedFlags(flags, new Set(["cwd", "target"]));
        try {
          const res = gateCommit({
            cwd,
            target: optBoolFlag(flags, "target"),
          });
          emit(res, res.ok ? 0 : 1);
        } catch (e) {
          if (e instanceof CliExit) throw e;
          emit(
            {
              ok: false,
              gate: "commit",
              checkStatus: "not_run",
              guard: { verdict: "not_run" },
              error: "commit-input: " + commitInputError(e),
              ...(e instanceof ConfigSchemaError
                ? {
                    detail: `${e.source}: ${e.issues.join("; ")}`,
                    configSource: e.source,
                    configIssues: e.issues,
                  }
                : {}),
            },
            1,
          );
        }
      }
      if (sub === "integrate") {
        assertAllowedFlags(flags, new Set(["cwd", "base", "candidate"]));
        const base = optStrFlag(flags, "base");
        if (!base)
          emit({ ok: false, error: "missing-required-flag:--base" }, 2);
        const res = gateIntegrate({
          cwd,
          base,
          candidateSha: optStrFlag(flags, "candidate"),
        });
        emit(res, res.ok ? 0 : 1);
      }
      if (sub === "push") {
        assertAllowedFlags(
          flags,
          new Set([
            "cwd",
            "remote",
            "readback-ref",
            "expected-sha",
            "pre-push",
          ]),
        );
        const res = gatePush({
          cwd,
          remote: optStrFlag(flags, "remote"),
          readbackRef: optStrFlag(flags, "readback-ref"),
          expectedSha: optStrFlag(flags, "expected-sha"),
          prePush: optBoolFlag(flags, "pre-push"),
        });
        emit(res, res.ok ? 0 : 1);
      }
      emit({ ok: false, error: "usage: dn gate <commit|integrate|push>" }, 2);
    }
    case "op": {
      assertMaxPositional(positional, 2);
      if (sub === "record") {
        assertAllowedFlags(
          flags,
          new Set([
            "cwd",
            "store",
            "id",
            "action",
            "target",
            "status",
            "key",
            "detail",
          ]),
        );
        const id = optStrFlag(flags, "id");
        const action = optStrFlag(flags, "action");
        const target = optStrFlag(flags, "target");
        const rawStatus = optStrFlag(flags, "status");
        if (!id || !action || !target || !rawStatus) {
          emit(
            {
              ok: false,
              error:
                "missing-required-flags: --id, --action, --target, and --status are required",
            },
            2,
          );
        }
        const parsedStatus = OpStatusSchema.safeParse(rawStatus);
        if (!parsedStatus.success) {
          emit(
            {
              ok: false,
              error: `invalid-status:${rawStatus} (expected started|succeeded|failed|unknown)`,
            },
            2,
          );
        }
        const res = recordOp({
          cwd,
          store: optStrFlag(flags, "store"),
          id,
          action,
          target,
          status: parsedStatus.data as OpStatus,
          key: optStrFlag(flags, "key"),
          detail: optStrFlag(flags, "detail"),
        });
        if (!res.ok) emit({ ok: false, error: res.error }, res.exitCode ?? 1);
        emit(res, 0);
      }
      if (sub === "status") {
        assertAllowedFlags(flags, new Set(["cwd", "store", "id", "status"]));
        const rawStatus = optStrFlag(flags, "status");
        let statusFilter: OpStatus | undefined;
        if (rawStatus !== undefined) {
          const parsedStatus = OpStatusSchema.safeParse(rawStatus);
          if (!parsedStatus.success) {
            emit(
              {
                ok: false,
                error: `invalid-status:${rawStatus} (expected started|succeeded|failed|unknown)`,
              },
              2,
            );
          }
          statusFilter = parsedStatus.data;
        }
        const res = getOpStatus({
          cwd,
          store: optStrFlag(flags, "store"),
          id: optStrFlag(flags, "id"),
          status: statusFilter,
        });
        if (!res.ok) emit(res, 1);
        emit(res, 0);
      }
      emit({ ok: false, error: "usage: dn op <record|status>" }, 2);
    }
    case "health": {
      assertMaxPositional(positional, 2);
      if (sub === "run") {
        assertAllowedFlags(flags, new Set(["cwd", "timeout-ms", "format"]));
        const format = optStrFlag(flags, "format") ?? "json";
        if (format !== "json" && format !== "md") {
          emit(
            { ok: false, error: `invalid-format:${format} (expected json|md)` },
            2,
          );
        }
        const res = runHealthChecks({
          cwd,
          timeoutMs: optNumFlag(flags, "timeout-ms", 60_000),
          format,
        });
        if (!res.ok) emit(res, 2);
        if (format === "md") writeRawAndExit(res.markdown, 0);
        emit(res.report, 0);
      }
      if (sub === "feedback") {
        assertAllowedFlags(flags, new Set(["type", "format"]));
        const rawType = optStrFlag(flags, "type") ?? "practice";
        if (rawType !== "defect" && rawType !== "practice") {
          emit(
            {
              ok: false,
              error: `invalid-type:${rawType} (expected defect|practice)`,
            },
            2,
          );
        }
        const format = optStrFlag(flags, "format") ?? "md";
        if (format !== "md" && format !== "json") {
          emit(
            { ok: false, error: `invalid-format:${format} (expected md|json)` },
            2,
          );
        }
        const draft = draftFeedback(VERSION, null, rawType);
        if (format === "md") {
          writeRawAndExit(feedbackMarkdown(draft.draft), 0);
        }
        emit(draft.draft, 0);
      }
      emit({ ok: false, error: "usage: dn health <run|feedback>" }, 2);
    }
    default:
      emit({ ok: false, error: DN_TOP_USAGE }, 2);
  }
}

export function runInProcess(argv: string[], defaultCwd: string) {
  const capture = { stdout: [] as string[] };
  const prev = activeCapture;
  activeCapture = capture;
  let exitCode = 0;
  try {
    dispatch(argv, defaultCwd);
  } catch (err) {
    if (err instanceof CliExit) {
      exitCode = err.code;
    } else {
      activeCapture = prev;
      throw err;
    }
  } finally {
    activeCapture = prev;
  }
  return { exitCode, stdout: capture.stdout.join("") };
}
