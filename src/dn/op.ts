import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { git, resolveGitRepoRoot } from "../shared/git.ts";

export const OpStatusSchema = z.enum([
  "started",
  "succeeded",
  "failed",
  "unknown",
]);
export type OpStatus = z.infer<typeof OpStatusSchema>;

export const OpRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().trim().min(1),
    action: z.string().trim().min(1),
    target: z.string().trim().min(1),
    status: OpStatusSchema,
    key: z.string().nullable(),
    detail: z.string().nullable(),
    recordedAt: z.string().datetime(),
  })
  .strict();
export type OpRecord = z.infer<typeof OpRecordSchema>;

export interface OpSummary {
  id: string;
  action: string;
  target: string;
  status: OpStatus;
  key: string | null;
  detail: string | null;
  recordedAt: string;
  safeToRetry: boolean;
  guidance: string;
  history: OpRecord[];
}

export function resolveOpStorePath(
  cwd: string,
  explicitStore?: string | undefined,
):
  | { ok: true; filePath: string; dirPath: string }
  | { ok: false; error: string } {
  const rawBase = explicitStore ?? process.env.DEVNORM_OP_STORE;
  let dirPath: string;
  if (rawBase && rawBase.trim()) {
    dirPath = path.resolve(rawBase.trim());
  } else {
    const repoRoot = resolveGitRepoRoot(cwd);
    if (!repoRoot) {
      return {
        ok: false,
        error: "op-store-unavailable: not a git repo and no --store provided",
      };
    }
    const common = git(["rev-parse", "--git-common-dir"], { cwd: repoRoot });
    if (common.code !== 0 || !common.stdout.trim()) {
      return {
        ok: false,
        error: "op-store-unavailable: cannot resolve git common dir",
      };
    }
    const commonAbs = path.resolve(repoRoot, common.stdout.trim());
    dirPath = path.join(commonAbs, "devnorm");
  }
  const filePath = path.join(dirPath, "ops.jsonl");
  return { ok: true, filePath, dirPath };
}

function assertNotSymlink(target: string, label: string): string | null {
  try {
    const st = lstatSync(target);
    if (st.isSymbolicLink()) {
      return `unsafe-op-store: ${label} must not be a symlink`;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      return `op-store-unavailable: ${label}`;
    }
  }
  return null;
}

function readOpRecords(
  filePath: string,
  dirPath: string,
): { ok: true; records: OpRecord[] } | { ok: false; error: string } {
  const dirErr = assertNotSymlink(dirPath, "store directory");
  if (dirErr) return { ok: false, error: dirErr };
  const fileErr = assertNotSymlink(filePath, "ops.jsonl");
  if (fileErr) return { ok: false, error: fileErr };
  if (!existsSync(filePath)) {
    return { ok: true, records: [] };
  }
  const st = statSync(filePath);
  if (!st.isFile()) {
    return {
      ok: false,
      error: "unsafe-op-store: ops.jsonl is not a regular file",
    };
  }
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    return {
      ok: false,
      error: "op-store-unavailable: failed to read ops.jsonl",
    };
  }
  const records: OpRecord[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    try {
      const parsed = OpRecordSchema.parse(JSON.parse(line));
      records.push(parsed);
    } catch {
      return {
        ok: false,
        error: `corrupt-op-store: invalid record at line ${i + 1}`,
      };
    }
  }
  return { ok: true, records };
}

function summarizeOpHistory(history: OpRecord[]): OpSummary {
  const latest = history[history.length - 1]!;
  // Per Retry.tla (NewIdAfterResult): both succeeded and failed are terminal for a given op ID.
  // Retrying after a confirmed failure requires minting a new --id.
  const guidance =
    latest.status === "succeeded"
      ? "Operation already succeeded; do not re-send."
      : latest.status === "failed"
        ? "Operation terminally failed for this ID; query/fix cause and mint a new --id to retry."
        : latest.status === "unknown"
          ? "Outcome is unknown; query the original target read-only before deciding. Never resend while unknown."
          : "Operation is in flight; query the original operation ID read-only before taking further action.";
  return {
    id: latest.id,
    action: latest.action,
    target: latest.target,
    status: latest.status,
    key: latest.key,
    detail: latest.detail,
    recordedAt: latest.recordedAt,
    safeToRetry: latest.status === "failed",
    guidance,
    history,
  };
}

export function recordOp(opts: {
  cwd: string;
  store?: string | undefined;
  id: string;
  action: string;
  target: string;
  status: OpStatus;
  key?: string | undefined;
  detail?: string | undefined;
}):
  | {
      ok: true;
      action: "record";
      deduplicated: boolean;
      storePath: string;
      op: OpSummary;
    }
  | { ok: false; error: string; exitCode?: number } {
  const loc = resolveOpStorePath(opts.cwd, opts.store);
  if (!loc.ok) return { ok: false, error: loc.error, exitCode: 1 };

  const id = opts.id.trim();
  const action = opts.action.trim();
  const target = opts.target.trim();
  const key = opts.key?.trim() || null;
  const detail = opts.detail?.trim() || null;
  if (!id || !action || !target) {
    return {
      ok: false,
      error: "missing-op-fields: --id, --action, and --target are required",
      exitCode: 2,
    };
  }

  const loaded = readOpRecords(loc.filePath, loc.dirPath);
  if (!loaded.ok) return { ok: false, error: loaded.error, exitCode: 1 };

  const existing = loaded.records.filter((r) => r.id === id);
  if (existing.length > 0) {
    const latest = existing[existing.length - 1]!;
    if (latest.action !== action || latest.target !== target) {
      return {
        ok: false,
        error: `op-id-conflict: id '${id}' already bound to (${latest.action}, ${latest.target})`,
        exitCode: 1,
      };
    }
    const isExactReplay =
      latest.status === opts.status && (latest.key ?? null) === key;
    if (isExactReplay) {
      return {
        ok: true,
        action: "record",
        deduplicated: true,
        storePath: loc.filePath,
        op: summarizeOpHistory(existing),
      };
    }
    if (latest.status === "succeeded" || latest.status === "failed") {
      return {
        ok: false,
        error: `op-already-terminal: id '${id}' is already '${latest.status}'; mint a new --id for a new attempt`,
        exitCode: 1,
      };
    }
    if (latest.status === "unknown" && opts.status === "started") {
      return {
        ok: false,
        error: `invalid-op-transition: cannot transition id '${id}' from 'unknown' back to 'started'`,
        exitCode: 1,
      };
    }
  }

  const record: OpRecord = {
    schemaVersion: 1,
    id,
    action,
    target,
    status: opts.status,
    key,
    detail,
    recordedAt: new Date().toISOString(),
  };

  try {
    mkdirSync(loc.dirPath, { recursive: true, mode: 0o700 });
    chmodSync(loc.dirPath, 0o700);
    const dirErr = assertNotSymlink(loc.dirPath, "store directory");
    if (dirErr) return { ok: false, error: dirErr, exitCode: 1 };
    const fileErr = assertNotSymlink(loc.filePath, "ops.jsonl");
    if (fileErr) return { ok: false, error: fileErr, exitCode: 1 };
    appendFileSync(loc.filePath, JSON.stringify(record) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    chmodSync(loc.filePath, 0o600);
  } catch {
    return {
      ok: false,
      error: "op-store-write-failed: cannot append to ops.jsonl",
      exitCode: 1,
    };
  }

  return {
    ok: true,
    action: "record",
    deduplicated: false,
    storePath: loc.filePath,
    op: summarizeOpHistory([...existing, record]),
  };
}

export function getOpStatus(opts: {
  cwd: string;
  store?: string | undefined;
  id?: string | undefined;
  status?: OpStatus | undefined;
}):
  | {
      ok: true;
      action: "status";
      storePath: string;
      storePresent: boolean;
      ops: OpSummary[];
    }
  | { ok: false; error: string } {
  const loc = resolveOpStorePath(opts.cwd, opts.store);
  if (!loc.ok) return { ok: false, error: loc.error };

  const loaded = readOpRecords(loc.filePath, loc.dirPath);
  if (!loaded.ok) return { ok: false, error: loaded.error };

  const grouped = new Map<string, OpRecord[]>();
  for (const r of loaded.records) {
    const list = grouped.get(r.id);
    if (list) list.push(r);
    else grouped.set(r.id, [r]);
  }

  let ops = [...grouped.values()].map(summarizeOpHistory);
  if (opts.id) {
    ops = ops.filter((o) => o.id === opts.id);
  }
  if (opts.status) {
    ops = ops.filter((o) => o.status === opts.status);
  }
  ops.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));

  return {
    ok: true,
    action: "status",
    storePath: loc.filePath,
    storePresent: existsSync(loc.filePath),
    ops,
  };
}
