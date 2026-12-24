#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  analyzeFeedback,
  exportPublicFeedback,
  FEEDBACK_STATUSES,
  FEEDBACK_TYPES,
  filterFeedbackEntries,
  formatAnalysisMarkdown,
  formatListMarkdown,
  parseDnFeedbackDraft,
  readFeedbackStore,
  resolveFeedbackDir,
  saveFeedback,
  updateFeedback,
  type FeedbackFilters,
  type FeedbackStatus,
  type FeedbackType,
} from "../../src/maintainers/feedback-store.ts";

const rootDir = path.resolve(import.meta.dir, "../..");

function emit(data: unknown, code = 0): never {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
  process.exit(code);
}

interface SubcommandSpec {
  valueFlags: ReadonlySet<string>;
  boolFlags: ReadonlySet<string>;
  usage: string;
}

const SPECS: Record<string, SubcommandSpec> = {
  save: {
    valueFlags: new Set([
      "project",
      "slug",
      "topic",
      "title",
      "type",
      "status",
      "file",
      "kit-version",
      "dn-version",
      "blocking",
      "resolved",
      "issue-url",
      "context",
      "expected",
      "observed",
      "scope",
      "proposal",
      "evidence",
      "cost",
      "unknowns",
      "local-notes",
      "dir",
      "format",
    ]),
    boolFlags: new Set(["stdin"]),
    usage:
      "Usage: feedback save --project NAME --slug SLUG [--topic TOPIC] [--title TITLE] [--type defect|practice] [--status new|watching|adopted|dismissed] [--file PATH | --stdin] [--kit-version V] [--dn-version V] [--blocking true|false] [--resolved true|false] [--issue-url URL] [--context TEXT] [--expected TEXT] [--observed TEXT] [--scope TEXT] [--proposal TEXT] [--evidence TEXT] [--cost TEXT] [--unknowns TEXT] [--local-notes TEXT] [--dir DIR] [--format json|md]",
  },
  list: {
    valueFlags: new Set([
      "status",
      "type",
      "project",
      "topic",
      "since",
      "dir",
      "format",
    ]),
    boolFlags: new Set(["active"]),
    usage:
      "Usage: feedback list [--status CSV] [--active] [--type defect|practice] [--project NAME] [--topic TOPIC] [--since YYYY-MM-DD] [--dir DIR] [--format md|json]",
  },
  analyze: {
    valueFlags: new Set([
      "status",
      "type",
      "project",
      "topic",
      "since",
      "dir",
      "format",
    ]),
    boolFlags: new Set(["active"]),
    usage:
      "Usage: feedback analyze [--status CSV] [--active] [--type defect|practice] [--project NAME] [--topic TOPIC] [--since YYYY-MM-DD] [--dir DIR] [--format md|json]",
  },
  update: {
    valueFlags: new Set([
      "id",
      "status",
      "topic",
      "type",
      "title",
      "blocking",
      "resolved",
      "issue-url",
      "context",
      "expected",
      "observed",
      "scope",
      "proposal",
      "evidence",
      "cost",
      "unknowns",
      "local-notes",
      "append-note",
      "dir",
      "format",
    ]),
    boolFlags: new Set(),
    usage:
      "Usage: feedback update --id ID [--status new|watching|adopted|dismissed] [--topic TOPIC] [--type defect|practice] [--title TITLE] [--blocking true|false|null] [--resolved true|false|null] [--issue-url URL|null] [--context TEXT] [--expected TEXT] [--observed TEXT] [--scope TEXT] [--proposal TEXT] [--evidence TEXT] [--cost TEXT] [--unknowns TEXT] [--local-notes TEXT] [--append-note TEXT] [--dir DIR] [--format json|md]",
  },
  export: {
    valueFlags: new Set(["id", "dir", "format"]),
    boolFlags: new Set(),
    usage: "Usage: feedback export --id ID [--dir DIR] [--format md|json]",
  },
};

const GLOBAL_USAGE = [
  "Usage: feedback <save|list|analyze|update|export> [options]",
  "",
  "Manage local DevNorm feedback stored outside Git repositories (default: ~/.local/state/devnorm/feedback/).",
  "Override directory with --dir or DEVNORM_FEEDBACK_DIR.",
  "",
  ...Object.values(SPECS).map((s) => "  " + s.usage),
].join("\n");

function parseArgs(
  rawArgs: string[],
  spec: SubcommandSpec,
): { values: Map<string, string>; bools: Set<string> } {
  const values = new Map<string, string>();
  const bools = new Set<string>();
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i]!;
    if (!arg.startsWith("--")) {
      emit({ ok: false, error: `unexpected-positional:${arg}` }, 2);
    }
    const eq = arg.indexOf("=");
    const key = arg.slice(2, eq < 0 ? undefined : eq);
    if (values.has(key) || bools.has(key)) {
      emit({ ok: false, error: `duplicate-flag:--${key}` }, 2);
    }
    if (spec.boolFlags.has(key)) {
      if (eq >= 0) {
        emit({ ok: false, error: `flag-takes-no-value:--${key}` }, 2);
      }
      bools.add(key);
    } else if (spec.valueFlags.has(key)) {
      if (eq >= 0) {
        values.set(key, arg.slice(eq + 1));
      } else {
        const next = rawArgs[i + 1];
        if (next === undefined) {
          emit({ ok: false, error: `missing-value:--${key}` }, 2);
        }
        values.set(key, next);
        i++;
      }
    } else {
      emit({ ok: false, error: `unknown-flag:--${key}` }, 2);
    }
  }
  return { values, bools };
}

function parseType(raw: string | undefined): FeedbackType | undefined {
  if (raw === undefined) return undefined;
  if (!(FEEDBACK_TYPES as readonly string[]).includes(raw)) {
    emit({ ok: false, error: `invalid-type:${raw}` }, 2);
  }
  return raw as FeedbackType;
}

function parseStatus(raw: string | undefined): FeedbackStatus | undefined {
  if (raw === undefined) return undefined;
  if (!(FEEDBACK_STATUSES as readonly string[]).includes(raw)) {
    emit({ ok: false, error: `invalid-status:${raw}` }, 2);
  }
  return raw as FeedbackStatus;
}

function parseStatusList(
  raw: string | undefined,
  activeOnly: boolean,
): FeedbackStatus[] | undefined {
  if (raw !== undefined && activeOnly) {
    emit({ ok: false, error: "mutually-exclusive:--status-and---active" }, 2);
  }
  if (activeOnly) return ["new", "watching"];
  if (raw === undefined) return undefined;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    emit({ ok: false, error: "invalid-status:empty" }, 2);
  }
  return parts.map((p) => parseStatus(p)!);
}

function parseNullableBool(
  raw: string | undefined,
  flag: string,
  allowNull: boolean,
): boolean | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (allowNull && (raw === "null" || raw === "unknown")) return null;
  emit({ ok: false, error: `invalid-${flag}:${raw}` }, 2);
}

function parseFormat(
  raw: string | undefined,
  fallback: "json" | "md",
): "json" | "md" {
  const fmt = raw ?? fallback;
  if (fmt !== "json" && fmt !== "md") {
    emit({ ok: false, error: `invalid-format:${fmt}` }, 2);
  }
  return fmt;
}

function readPackageVersion(): string | null {
  try {
    const pkg = JSON.parse(
      readFileSync(path.join(rootDir, "package.json"), "utf8"),
    ) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function buildFilters(
  values: Map<string, string>,
  bools: Set<string>,
): FeedbackFilters {
  return {
    statuses: parseStatusList(values.get("status"), bools.has("active")),
    type: parseType(values.get("type")),
    project: values.get("project"),
    topic: values.get("topic"),
    since: values.get("since"),
  };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    process.stdout.write(GLOBAL_USAGE + "\n");
    return;
  }

  const sub = argv[0]!;
  const spec = SPECS[sub];
  if (!spec) {
    emit({ ok: false, error: `unknown-subcommand:${sub}` }, 2);
  }
  const rest = argv.slice(1);
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(spec.usage + "\n");
    return;
  }
  const { values, bools } = parseArgs(rest, spec);
  const dir = resolveFeedbackDir(values.get("dir"));

  if (sub === "save") {
    const project = values.get("project");
    const slug = values.get("slug");
    if (!project || !slug) {
      emit({ ok: false, error: "required:--project-and---slug" }, 2);
    }
    const filePath = values.get("file");
    const useStdin = bools.has("stdin");
    if (filePath && useStdin) {
      emit({ ok: false, error: "mutually-exclusive:--file-and---stdin" }, 2);
    }

    let draftRaw = "";
    if (filePath) {
      draftRaw = readFileSync(path.resolve(filePath), "utf8");
    } else if (useStdin) {
      draftRaw = await readStdinText();
    } else if (!process.stdin.isTTY) {
      draftRaw = await readStdinText();
    }

    const draft = draftRaw.trim() ? parseDnFeedbackDraft(draftRaw) : undefined;
    const defaultDn = readPackageVersion();
    const dnVersionFlag = values.get("dn-version");
    const kitVersionFlag = values.get("kit-version");
    const issueUrlFlag = values.get("issue-url");

    const saved = saveFeedback({
      dir,
      project,
      slug,
      topic: values.get("topic"),
      title: values.get("title"),
      type: parseType(values.get("type")),
      status: parseStatus(values.get("status")),
      kitVersion:
        kitVersionFlag !== undefined
          ? kitVersionFlag === "null" || kitVersionFlag === "unknown"
            ? null
            : kitVersionFlag
          : undefined,
      dnVersion:
        dnVersionFlag !== undefined
          ? dnVersionFlag === "null" || dnVersionFlag === "unknown"
            ? null
            : dnVersionFlag
          : draft?.dnVersion !== undefined
            ? draft.dnVersion
            : defaultDn,
      blocking: parseNullableBool(values.get("blocking"), "blocking", false),
      resolved: parseNullableBool(values.get("resolved"), "resolved", false),
      issueUrl:
        issueUrlFlag !== undefined
          ? issueUrlFlag === "null"
            ? null
            : issueUrlFlag
          : undefined,
      draft,
      context: values.get("context"),
      expected: values.get("expected"),
      observed: values.get("observed"),
      scope: values.get("scope"),
      proposal: values.get("proposal"),
      evidence: values.get("evidence"),
      cost: values.get("cost"),
      unknowns: values.get("unknowns"),
      localNotes: values.get("local-notes"),
    });

    const format = parseFormat(values.get("format"), "json");
    if (format === "md") {
      process.stdout.write(
        `Saved ${saved.file} (${saved.record.id}, rev ${saved.record.revision})\n`,
      );
      return;
    }
    emit({
      ok: true,
      file: saved.file,
      path: saved.path,
      record: saved.record,
    });
  }

  if (sub === "list") {
    const filters = buildFilters(values, bools);
    const snapshot = readFeedbackStore(dir);
    const entries = filterFeedbackEntries(snapshot.entries, filters);
    const format = parseFormat(values.get("format"), "md");
    if (format === "json") {
      emit({
        ok: true,
        dir: snapshot.dir,
        entries,
        invalid: snapshot.invalid,
      });
    }
    process.stdout.write(formatListMarkdown(entries, snapshot.invalid));
    return;
  }

  if (sub === "analyze") {
    const filters = buildFilters(values, bools);
    const report = analyzeFeedback(dir, filters);
    const format = parseFormat(values.get("format"), "md");
    if (format === "json") {
      emit({ ok: true, ...report });
    }
    process.stdout.write(formatAnalysisMarkdown(report));
    return;
  }

  if (sub === "update") {
    const id = values.get("id");
    if (!id) emit({ ok: false, error: "required:--id" }, 2);
    const issueUrlFlag = values.get("issue-url");
    const updated = updateFeedback({
      dir,
      id,
      status: parseStatus(values.get("status")),
      topic: values.get("topic"),
      type: parseType(values.get("type")),
      title: values.get("title"),
      blocking: parseNullableBool(values.get("blocking"), "blocking", true),
      resolved: parseNullableBool(values.get("resolved"), "resolved", true),
      issueUrl:
        issueUrlFlag !== undefined
          ? issueUrlFlag === "null"
            ? null
            : issueUrlFlag
          : undefined,
      context: values.get("context"),
      expected: values.get("expected"),
      observed: values.get("observed"),
      scope: values.get("scope"),
      proposal: values.get("proposal"),
      evidence: values.get("evidence"),
      cost: values.get("cost"),
      unknowns: values.get("unknowns"),
      localNotes: values.get("local-notes"),
      appendNote: values.get("append-note"),
    });
    const format = parseFormat(values.get("format"), "json");
    if (format === "md") {
      process.stdout.write(
        `Updated ${updated.file} (${updated.record.id}, rev ${updated.record.revision}, status=${updated.record.status})\n`,
      );
      return;
    }
    emit({
      ok: true,
      file: updated.file,
      path: updated.path,
      record: updated.record,
    });
  }

  if (sub === "export") {
    const id = values.get("id");
    if (!id) emit({ ok: false, error: "required:--id" }, 2);
    const exported = exportPublicFeedback(dir, id);
    const format = parseFormat(values.get("format"), "md");
    if (format === "json") {
      emit(exported.draft);
    }
    process.stdout.write(exported.markdown);
    return;
  }
}

main().catch((err) => {
  emit(
    { ok: false, error: err instanceof Error ? err.message : String(err) },
    1,
  );
});
