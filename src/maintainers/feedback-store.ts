import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { feedbackMarkdown } from "../dn/feedback.ts";
import { resolveGitRepoRoot } from "../shared/git.ts";

export const FEEDBACK_TYPES = ["defect", "practice"] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_STATUSES = [
  "new",
  "watching",
  "adopted",
  "dismissed",
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const PUBLIC_TEXT_FIELDS = [
  "context",
  "expected",
  "observed",
  "scope",
  "proposal",
  "evidence",
  "cost",
  "unknowns",
] as const;
export type PublicTextField = (typeof PUBLIC_TEXT_FIELDS)[number];

export const ALL_TEXT_FIELDS = [...PUBLIC_TEXT_FIELDS, "localNotes"] as const;
export type TextField = (typeof ALL_TEXT_FIELDS)[number];

const IDENTIFIER_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FRONTMATTER_KEYS = [
  "formatVersion",
  "id",
  "revision",
  "type",
  "status",
  "project",
  "topic",
  "kitVersion",
  "dnVersion",
  "blocking",
  "resolved",
  "createdAt",
  "updatedAt",
  "issueUrl",
] as const;

export const FeedbackFrontmatterSchema = z.object({
  formatVersion: z.literal(1),
  id: z.string().min(1).max(128),
  revision: z.number().int().min(1),
  type: z.enum(FEEDBACK_TYPES),
  status: z.enum(FEEDBACK_STATUSES),
  project: z.string().regex(IDENTIFIER_RE),
  topic: z.string().regex(IDENTIFIER_RE),
  kitVersion: z.string().nullable(),
  dnVersion: z.string().nullable(),
  blocking: z.boolean().nullable(),
  resolved: z.boolean().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  issueUrl: z.string().nullable(),
});

export type FeedbackFrontmatter = z.infer<typeof FeedbackFrontmatterSchema>;

export interface FeedbackRecord extends FeedbackFrontmatter {
  title: string;
  context: string;
  expected: string;
  observed: string;
  scope: string;
  proposal: string;
  evidence: string;
  cost: string;
  unknowns: string;
  localNotes: string;
}

export interface StoredFeedbackEntry {
  file: string;
  path: string;
  record: FeedbackRecord;
}

export interface InvalidFeedbackFile {
  file: string;
  error: string;
}

export interface FeedbackStoreSnapshot {
  dir: string;
  entries: StoredFeedbackEntry[];
  invalid: InvalidFeedbackFile[];
}

export interface ParsedDnDraft {
  id?: string | undefined;
  revision?: number | undefined;
  type?: FeedbackType | undefined;
  kitVersion?: string | null | undefined;
  dnVersion?: string | null | undefined;
  blocking?: boolean | null | undefined;
  resolved?: boolean | null | undefined;
  context?: string | undefined;
  expected?: string | undefined;
  observed?: string | undefined;
  scope?: string | undefined;
  proposal?: string | undefined;
  evidence?: string | undefined;
  cost?: string | undefined;
  unknowns?: string | undefined;
}

export interface FeedbackFilters {
  statuses?: FeedbackStatus[] | undefined;
  type?: FeedbackType | undefined;
  project?: string | undefined;
  topic?: string | undefined;
  since?: string | undefined;
}

export type TopicRecommendation =
  "fix-defect" | "promote-general" | "keep-watching" | "closed";

export interface FeedbackTopicCluster {
  topic: string;
  recommendation: TopicRecommendation;
  totalEntries: number;
  activeEntries: number;
  distinctProjects: number;
  activeProjects: string[];
  allProjects: string[];
  hasDefect: boolean;
  hasBlocking: boolean;
  latestUpdatedAt: string;
  ids: string[];
}

export interface FeedbackAnalysisReport {
  dir: string;
  totalEntries: number;
  matchedEntries: number;
  invalidCount: number;
  invalid: InvalidFeedbackFile[];
  blockingOpen: number;
  byStatus: Record<FeedbackStatus, number>;
  byType: Record<FeedbackType, number>;
  byKitVersion: Record<string, number>;
  clusters: FeedbackTopicCluster[];
}

export function defaultFeedbackDir(): string {
  return path.join(homedir(), ".local", "state", "devnorm", "feedback");
}

export function resolveFeedbackDir(explicitDir?: string): string {
  return path.resolve(
    explicitDir || process.env.DEVNORM_FEEDBACK_DIR || defaultFeedbackDir(),
  );
}

function realpathSafe(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

export function assertSafeFeedbackDir(dir: string, forWrite: boolean): void {
  const resolved = path.resolve(dir);
  if (existsSync(resolved)) {
    const st = lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error(
        "feedback-dir-symlink-rejected: use a real directory outside Git checkouts",
      );
    }
    if (!st.isDirectory()) {
      throw new Error("feedback-dir-not-a-directory");
    }
  }
  if (!forWrite) return;

  // Also reject any symlinked ancestor component directly under resolved if existing,
  // and refuse writing inside any Git repository (unless the repo root is literally $HOME).
  let ancestor = resolved;
  while (!existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const repoRoot = resolveGitRepoRoot(ancestor);
  if (repoRoot !== null) {
    const homeReal = realpathSafe(homedir());
    if (repoRoot !== homeReal) {
      throw new Error(
        "feedback-dir-inside-git-repo: store feedback outside Git checkouts",
      );
    }
  }
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!cleaned) {
    throw new Error("invalid-slug: must contain alphanumeric characters");
  }
  if (cleaned.length > 64) {
    throw new Error("invalid-slug: max length is 64 characters");
  }
  return cleaned;
}

function normalizeDraftValue(v: string): string {
  return v.trim();
}

function isPublicTextField(key: string): key is PublicTextField {
  return (PUBLIC_TEXT_FIELDS as readonly string[]).includes(key);
}

const DnJsonDraftSchema = z
  .object({
    formatVersion: z.literal(1).optional(),
    id: z.string().min(1).max(128).optional(),
    revision: z.number().int().min(1).optional(),
    type: z.enum(FEEDBACK_TYPES).optional(),
    kitVersion: z.string().nullable().optional(),
    dnVersion: z.string().nullable().optional(),
    blocking: z.boolean().nullable().optional(),
    resolved: z.boolean().nullable().optional(),
    context: z.string().optional(),
    expected: z.string().optional(),
    observed: z.string().optional(),
    scope: z.string().optional(),
    proposal: z.string().optional(),
    evidence: z.string().optional(),
    cost: z.string().optional(),
    unknowns: z.string().optional(),
  })
  .strict();

export function parseDnFeedbackDraft(raw: string): ParsedDnDraft {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new Error(
      "empty-draft: expected dn health feedback JSON or Markdown",
    );
  }
  if (normalized.startsWith("{")) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(normalized);
    } catch {
      throw new Error("invalid-draft-json");
    }
    const res = DnJsonDraftSchema.safeParse(parsedJson);
    if (!res.success) {
      throw new Error(
        `invalid-draft-json: ${res.error.issues[0]?.message ?? "schema mismatch"}`,
      );
    }
    const d = res.data;
    return {
      id: d.id,
      revision: d.revision,
      type: d.type,
      kitVersion: d.kitVersion,
      dnVersion: d.dnVersion,
      blocking: d.blocking,
      resolved: d.resolved,
      context: d.context,
      expected: d.expected,
      observed: d.observed,
      scope: d.scope,
      proposal: d.proposal,
      evidence: d.evidence,
      cost: d.cost,
      unknowns: d.unknowns,
    };
  }

  const lines = normalized.split("\n");
  const draft: ParsedDnDraft = {};
  let recognized = 0;

  for (const line of lines) {
    const m = line.match(/^- ([a-zA-Z][a-zA-Z0-9]*) · (.*)$/);
    if (!m) continue;
    const key = m[1]!;
    const rawVal = normalizeDraftValue(m[2]!);

    if (key === "formatVersion") {
      if (rawVal !== "1") {
        throw new Error(`unsupported-draft-format-version: ${rawVal}`);
      }
      recognized++;
    } else if (key === "id") {
      if (!rawVal || rawVal === "<fill or mark unknown>") {
        throw new Error("invalid-draft-id");
      }
      draft.id = rawVal;
      recognized++;
    } else if (key === "revision") {
      const n = Number(rawVal);
      if (!Number.isInteger(n) || n < 1) {
        throw new Error(`invalid-draft-revision: ${rawVal}`);
      }
      draft.revision = n;
      recognized++;
    } else if (key === "type") {
      if (rawVal !== "defect" && rawVal !== "practice") {
        throw new Error(`invalid-draft-type: ${rawVal}`);
      }
      draft.type = rawVal;
      recognized++;
    } else if (key === "kitVersion") {
      draft.kitVersion =
        rawVal === "unknown" || rawVal === "<fill or mark unknown>" || !rawVal
          ? null
          : rawVal;
      recognized++;
    } else if (key === "dnVersion") {
      draft.dnVersion =
        rawVal === "unknown" || rawVal === "<fill or mark unknown>" || !rawVal
          ? null
          : rawVal;
      recognized++;
    } else if (key === "blocking") {
      if (rawVal === "true") draft.blocking = true;
      else if (rawVal === "false") draft.blocking = false;
      else if (rawVal === "unknown" || rawVal === "null") draft.blocking = null;
      else throw new Error(`invalid-draft-blocking: ${rawVal}`);
      recognized++;
    } else if (key === "resolved") {
      if (rawVal === "true") draft.resolved = true;
      else if (rawVal === "false") draft.resolved = false;
      else if (rawVal === "unknown" || rawVal === "null") draft.resolved = null;
      else throw new Error(`invalid-draft-resolved: ${rawVal}`);
      recognized++;
    } else if (isPublicTextField(key)) {
      draft[key] = rawVal === "<fill or mark unknown>" ? "" : rawVal;
      recognized++;
    }
  }

  if (recognized === 0) {
    throw new Error(
      "unrecognized-draft: expected dn health feedback JSON or Markdown bullets",
    );
  }
  return draft;
}

function serializeYamlValue(value: string | number | boolean | null): string {
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  return JSON.stringify(value);
}

export function serializeFeedbackRecord(record: FeedbackRecord): string {
  const fmLines = ["---"];
  for (const key of FRONTMATTER_KEYS) {
    fmLines.push(`${key}: ${serializeYamlValue(record[key])}`);
  }
  fmLines.push("---");

  const bodyLines = [
    ...fmLines,
    "",
    `# ${record.title.replace(/\r?\n/g, " ").trim() || record.topic}`,
    "",
  ];
  for (const field of ALL_TEXT_FIELDS) {
    bodyLines.push(`## ${field}`);
    const text = record[field].replace(/\r\n/g, "\n").trim();
    if (text) {
      bodyLines.push("", text);
    }
    bodyLines.push("");
  }
  return bodyLines.join("\n");
}

function coerceFrontmatterDates(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const copy: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const key of ["createdAt", "updatedAt"]) {
    const val = copy[key];
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      copy[key] = val.toISOString();
    }
  }
  return copy;
}

function isTextField(name: string): name is TextField {
  return (ALL_TEXT_FIELDS as readonly string[]).includes(name);
}

export function parseFeedbackMarkdown(raw: string): FeedbackRecord {
  const text = raw.replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n")) {
    throw new Error("missing-frontmatter");
  }
  const endIdx = text.indexOf("\n---\n", 4);
  const endEofIdx =
    endIdx === -1 && text.endsWith("\n---") ? text.length - 4 : -1;
  const splitIdx = endIdx !== -1 ? endIdx : endEofIdx;
  if (splitIdx === -1) {
    throw new Error("unterminated-frontmatter");
  }
  const fmRaw = text.slice(4, splitIdx);
  const body = endIdx !== -1 ? text.slice(endIdx + 5) : "";

  let parsedYaml: unknown;
  try {
    parsedYaml = Bun.YAML.parse(fmRaw);
  } catch {
    throw new Error("invalid-yaml-frontmatter");
  }
  const fmResult = FeedbackFrontmatterSchema.safeParse(
    coerceFrontmatterDates(parsedYaml),
  );
  if (!fmResult.success) {
    const issue = fmResult.error.issues[0];
    throw new Error(
      `invalid-frontmatter: ${issue?.path.join(".") || "root"} ${issue?.message ?? "invalid"}`,
    );
  }
  const fm = fmResult.data;

  const sections: Record<TextField, string> = {
    context: "",
    expected: "",
    observed: "",
    scope: "",
    proposal: "",
    evidence: "",
    cost: "",
    unknowns: "",
    localNotes: "",
  };

  let title = "";
  let currentField: TextField | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentField) {
      sections[currentField] = buffer.join("\n").trim();
    }
    buffer = [];
  };

  for (const line of body.split("\n")) {
    if (!title && currentField === null && line.startsWith("# ")) {
      title = line.slice(2).trim();
      continue;
    }
    if (line.startsWith("## ")) {
      const heading = line.slice(3).trim();
      if (isTextField(heading)) {
        flush();
        currentField = heading;
        continue;
      }
    }
    if (currentField !== null) {
      buffer.push(line);
    }
  }
  flush();

  return {
    ...fm,
    title: title || fm.topic,
    ...sections,
  };
}

function writeAtomic(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp-${randomUUID()}`,
  );
  let fd: number | null = null;
  try {
    fd = openSync(tmpPath, "wx", 0o600);
    writeSync(fd, content, 0, "utf8");
    closeSync(fd);
    fd = null;
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close failure on cleanup
      }
    }
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore unlink failure on cleanup
    }
    throw err;
  }
}

export function readFeedbackStore(dir: string): FeedbackStoreSnapshot {
  const resolved = path.resolve(dir);
  assertSafeFeedbackDir(resolved, false);
  if (!existsSync(resolved)) {
    return { dir: resolved, entries: [], invalid: [] };
  }

  const entries: StoredFeedbackEntry[] = [];
  const invalid: InvalidFeedbackFile[] = [];

  for (const name of readdirSync(resolved).sort()) {
    if (!name.endsWith(".md")) continue;
    const fullPath = path.join(resolved, name);
    try {
      const st = lstatSync(fullPath);
      if (st.isSymbolicLink()) {
        invalid.push({ file: name, error: "symlink-rejected" });
        continue;
      }
      if (!st.isFile()) {
        invalid.push({ file: name, error: "not-a-regular-file" });
        continue;
      }
      const raw = readFileSync(fullPath, "utf8");
      const record = parseFeedbackMarkdown(raw);
      entries.push({ file: name, path: fullPath, record });
    } catch (err) {
      invalid.push({
        file: name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  entries.sort((a, b) => {
    const cmp = b.record.updatedAt.localeCompare(a.record.updatedAt);
    return cmp !== 0 ? cmp : a.file.localeCompare(b.file);
  });

  return { dir: resolved, entries, invalid };
}

export interface SaveFeedbackOptions {
  dir: string;
  project: string;
  slug: string;
  topic?: string | undefined;
  title?: string | undefined;
  type?: FeedbackType | undefined;
  status?: FeedbackStatus | undefined;
  id?: string | undefined;
  revision?: number | undefined;
  kitVersion?: string | null | undefined;
  dnVersion?: string | null | undefined;
  blocking?: boolean | null | undefined;
  resolved?: boolean | null | undefined;
  issueUrl?: string | null | undefined;
  draft?: ParsedDnDraft | undefined;
  context?: string | undefined;
  expected?: string | undefined;
  observed?: string | undefined;
  scope?: string | undefined;
  proposal?: string | undefined;
  evidence?: string | undefined;
  cost?: string | undefined;
  unknowns?: string | undefined;
  localNotes?: string | undefined;
  now?: Date | undefined;
}

export function saveFeedback(opts: SaveFeedbackOptions): StoredFeedbackEntry {
  const dir = path.resolve(opts.dir);
  assertSafeFeedbackDir(dir, true);

  const slug = sanitizeSlug(opts.slug);
  const project = opts.project.trim();
  if (!IDENTIFIER_RE.test(project)) {
    throw new Error(
      "invalid-project: use 1-64 characters matching [a-zA-Z0-9._-]",
    );
  }
  const topic = opts.topic !== undefined ? sanitizeSlug(opts.topic) : slug;
  if (!IDENTIFIER_RE.test(topic)) {
    throw new Error(
      "invalid-topic: use 1-64 characters matching [a-zA-Z0-9._-]",
    );
  }

  const snapshot = readFeedbackStore(dir);
  const id = (opts.id ?? opts.draft?.id ?? randomUUID()).trim();
  if (!id || id.length > 128) {
    throw new Error("invalid-id: must be 1-128 characters");
  }
  if (snapshot.entries.some((e) => e.record.id === id)) {
    throw new Error("duplicate-feedback-id: use update --id <id> to revise");
  }

  const nowIso = (opts.now ?? new Date()).toISOString();
  const type = opts.type ?? opts.draft?.type ?? "practice";
  const status = opts.status ?? "new";
  const revision = opts.revision ?? opts.draft?.revision ?? 1;
  const kitVersion =
    opts.kitVersion !== undefined
      ? opts.kitVersion
      : (opts.draft?.kitVersion ?? null);
  const dnVersion =
    opts.dnVersion !== undefined
      ? opts.dnVersion
      : (opts.draft?.dnVersion ?? null);
  const blocking =
    opts.blocking !== undefined
      ? opts.blocking
      : (opts.draft?.blocking ?? null);
  const resolved =
    opts.resolved !== undefined
      ? opts.resolved
      : (opts.draft?.resolved ?? null);

  const record: FeedbackRecord = {
    formatVersion: 1,
    id,
    revision,
    type,
    status,
    project,
    topic,
    kitVersion,
    dnVersion,
    blocking,
    resolved,
    createdAt: nowIso,
    updatedAt: nowIso,
    issueUrl: opts.issueUrl ?? null,
    title: opts.title?.trim() || slug,
    context: opts.context ?? opts.draft?.context ?? "",
    expected: opts.expected ?? opts.draft?.expected ?? "",
    observed: opts.observed ?? opts.draft?.observed ?? "",
    scope: opts.scope ?? opts.draft?.scope ?? "",
    proposal: opts.proposal ?? opts.draft?.proposal ?? "",
    evidence: opts.evidence ?? opts.draft?.evidence ?? "",
    cost: opts.cost ?? opts.draft?.cost ?? "",
    unknowns: opts.unknowns ?? opts.draft?.unknowns ?? "",
    localNotes: opts.localNotes ?? "",
  };

  // Validate through schema before touching disk.
  FeedbackFrontmatterSchema.parse(record);

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const datePrefix = nowIso.slice(0, 10);
  const projectSlug =
    project
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "project";
  const baseName = `${datePrefix}-${projectSlug}-${slug}`;
  let file = `${baseName}.md`;
  let targetPath = path.join(dir, file);
  if (existsSync(targetPath)) {
    const shortId = id.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 8) || "dup";
    file = `${baseName}-${shortId}.md`;
    targetPath = path.join(dir, file);
    if (existsSync(targetPath)) {
      file = `${baseName}-${randomUUID().slice(0, 8)}.md`;
      targetPath = path.join(dir, file);
    }
  }

  writeAtomic(targetPath, serializeFeedbackRecord(record));
  return { file, path: targetPath, record };
}

function locateEntryById(
  snapshot: FeedbackStoreSnapshot,
  idQuery: string,
): StoredFeedbackEntry {
  const query = idQuery.trim();
  if (!query) throw new Error("missing-id");
  const exact = snapshot.entries.find((e) => e.record.id === query);
  if (exact) return exact;
  const prefixMatches = snapshot.entries.filter((e) =>
    e.record.id.startsWith(query),
  );
  if (prefixMatches.length === 1) return prefixMatches[0]!;
  if (prefixMatches.length > 1) {
    throw new Error(
      `ambiguous-feedback-id: prefix matches ${prefixMatches.length} entries`,
    );
  }
  throw new Error(`feedback-not-found: ${query}`);
}

export interface UpdateFeedbackOptions {
  dir: string;
  id: string;
  status?: FeedbackStatus | undefined;
  topic?: string | undefined;
  type?: FeedbackType | undefined;
  title?: string | undefined;
  blocking?: boolean | null | undefined;
  resolved?: boolean | null | undefined;
  issueUrl?: string | null | undefined;
  context?: string | undefined;
  expected?: string | undefined;
  observed?: string | undefined;
  scope?: string | undefined;
  proposal?: string | undefined;
  evidence?: string | undefined;
  cost?: string | undefined;
  unknowns?: string | undefined;
  localNotes?: string | undefined;
  appendNote?: string | undefined;
  now?: Date | undefined;
}

export function updateFeedback(
  opts: UpdateFeedbackOptions,
): StoredFeedbackEntry {
  const dir = path.resolve(opts.dir);
  assertSafeFeedbackDir(dir, true);
  const snapshot = readFeedbackStore(dir);
  const entry = locateEntryById(snapshot, opts.id);

  const st = lstatSync(entry.path);
  if (st.isSymbolicLink()) {
    throw new Error("symlink-rejected: refusing to overwrite symlink target");
  }

  const nextTopic =
    opts.topic !== undefined ? sanitizeSlug(opts.topic) : entry.record.topic;
  let nextNotes =
    opts.localNotes !== undefined ? opts.localNotes : entry.record.localNotes;
  if (opts.appendNote !== undefined && opts.appendNote.trim()) {
    const line = opts.appendNote.trim();
    nextNotes = nextNotes.trim() ? `${nextNotes.trim()}\n${line}` : line;
  }

  const updated: FeedbackRecord = {
    ...entry.record,
    revision: entry.record.revision + 1,
    updatedAt: (opts.now ?? new Date()).toISOString(),
    status: opts.status ?? entry.record.status,
    topic: nextTopic,
    type: opts.type ?? entry.record.type,
    title:
      opts.title !== undefined
        ? opts.title.trim() || nextTopic
        : entry.record.title,
    blocking:
      opts.blocking !== undefined ? opts.blocking : entry.record.blocking,
    resolved:
      opts.resolved !== undefined ? opts.resolved : entry.record.resolved,
    issueUrl:
      opts.issueUrl !== undefined ? opts.issueUrl : entry.record.issueUrl,
    context: opts.context ?? entry.record.context,
    expected: opts.expected ?? entry.record.expected,
    observed: opts.observed ?? entry.record.observed,
    scope: opts.scope ?? entry.record.scope,
    proposal: opts.proposal ?? entry.record.proposal,
    evidence: opts.evidence ?? entry.record.evidence,
    cost: opts.cost ?? entry.record.cost,
    unknowns: opts.unknowns ?? entry.record.unknowns,
    localNotes: nextNotes,
  };

  FeedbackFrontmatterSchema.parse(updated);
  writeAtomic(entry.path, serializeFeedbackRecord(updated));
  return { file: entry.file, path: entry.path, record: updated };
}

export function filterFeedbackEntries(
  entries: StoredFeedbackEntry[],
  filters: FeedbackFilters,
): StoredFeedbackEntry[] {
  if (filters.since !== undefined && !DATE_RE.test(filters.since)) {
    throw new Error("invalid-since: expected YYYY-MM-DD");
  }
  const statusSet =
    filters.statuses && filters.statuses.length > 0
      ? new Set(filters.statuses)
      : null;

  return entries.filter(({ record }) => {
    if (statusSet && !statusSet.has(record.status)) return false;
    if (filters.type && record.type !== filters.type) return false;
    if (filters.project && record.project !== filters.project) return false;
    if (filters.topic && record.topic !== filters.topic) return false;
    if (filters.since) {
      const createdDay = record.createdAt.slice(0, 10);
      const updatedDay = record.updatedAt.slice(0, 10);
      if (updatedDay < filters.since && createdDay < filters.since) {
        return false;
      }
    }
    return true;
  });
}

const REC_PRIORITY: Record<TopicRecommendation, number> = {
  "fix-defect": 0,
  "promote-general": 1,
  "keep-watching": 2,
  closed: 3,
};

export function analyzeFeedback(
  dir: string,
  filters: FeedbackFilters = {},
): FeedbackAnalysisReport {
  const snapshot = readFeedbackStore(dir);
  const matched = filterFeedbackEntries(snapshot.entries, filters);

  const byStatus: Record<FeedbackStatus, number> = {
    new: 0,
    watching: 0,
    adopted: 0,
    dismissed: 0,
  };
  const byType: Record<FeedbackType, number> = {
    defect: 0,
    practice: 0,
  };
  const byKitVersion: Record<string, number> = {};
  let blockingOpen = 0;

  const grouped = new Map<string, StoredFeedbackEntry[]>();

  for (const entry of matched) {
    const r = entry.record;
    byStatus[r.status]++;
    byType[r.type]++;
    const ver = r.kitVersion ?? "unknown";
    byKitVersion[ver] = (byKitVersion[ver] ?? 0) + 1;
    if (
      (r.status === "new" || r.status === "watching") &&
      r.blocking === true
    ) {
      blockingOpen++;
    }
    const list = grouped.get(r.topic);
    if (list) list.push(entry);
    else grouped.set(r.topic, [entry]);
  }

  const clusters: FeedbackTopicCluster[] = [];
  for (const [topic, items] of grouped) {
    const active = items.filter(
      (i) => i.record.status === "new" || i.record.status === "watching",
    );
    const activeProjects = [
      ...new Set(active.map((i) => i.record.project)),
    ].sort();
    const allProjects = [...new Set(items.map((i) => i.record.project))].sort();
    const hasDefect = active.some((i) => i.record.type === "defect");
    const hasBlocking = active.some((i) => i.record.blocking === true);

    let recommendation: TopicRecommendation;
    if (active.length === 0) recommendation = "closed";
    else if (hasDefect || hasBlocking) recommendation = "fix-defect";
    else if (activeProjects.length >= 2) recommendation = "promote-general";
    else recommendation = "keep-watching";

    const latestUpdatedAt = items.reduce(
      (max, item) =>
        item.record.updatedAt > max ? item.record.updatedAt : max,
      items[0]!.record.updatedAt,
    );

    clusters.push({
      topic,
      recommendation,
      totalEntries: items.length,
      activeEntries: active.length,
      distinctProjects: activeProjects.length,
      activeProjects,
      allProjects,
      hasDefect,
      hasBlocking,
      latestUpdatedAt,
      ids: items.map((i) => i.record.id),
    });
  }

  clusters.sort((a, b) => {
    const pr = REC_PRIORITY[a.recommendation] - REC_PRIORITY[b.recommendation];
    if (pr !== 0) return pr;
    if (b.distinctProjects !== a.distinctProjects) {
      return b.distinctProjects - a.distinctProjects;
    }
    return b.latestUpdatedAt.localeCompare(a.latestUpdatedAt);
  });

  return {
    dir: snapshot.dir,
    totalEntries: snapshot.entries.length,
    matchedEntries: matched.length,
    invalidCount: snapshot.invalid.length,
    invalid: snapshot.invalid,
    blockingOpen,
    byStatus,
    byType,
    byKitVersion,
    clusters,
  };
}

export interface ExportedPublicDraft {
  formatVersion: 1;
  id: string;
  revision: number;
  type: FeedbackType;
  kitVersion: string | null;
  dnVersion: string | null;
  blocking?: boolean;
  resolved?: boolean;
  context: string;
  expected: string;
  observed: string;
  scope: string;
  proposal: string;
  evidence: string;
  cost: string;
  unknowns: string;
}

export function exportPublicFeedback(
  dir: string,
  idQuery: string,
): { draft: ExportedPublicDraft; markdown: string } {
  const snapshot = readFeedbackStore(dir);
  const { record } = locateEntryById(snapshot, idQuery);

  const draft: ExportedPublicDraft = {
    formatVersion: 1,
    id: record.id,
    revision: record.revision,
    type: record.type,
    kitVersion: record.kitVersion,
    dnVersion: record.dnVersion,
    ...(record.blocking !== null ? { blocking: record.blocking } : {}),
    ...(record.resolved !== null ? { resolved: record.resolved } : {}),
    context: record.context,
    expected: record.expected,
    observed: record.observed,
    scope: record.scope,
    proposal: record.proposal,
    evidence: record.evidence,
    cost: record.cost,
    unknowns: record.unknowns,
  };

  const markdown = feedbackMarkdown({
    ...draft,
    id: draft.id as Parameters<typeof feedbackMarkdown>[0]["id"],
    dnVersion: draft.dnVersion ?? "unknown",
  });

  return { draft, markdown };
}

export function formatListMarkdown(
  entries: StoredFeedbackEntry[],
  invalid: InvalidFeedbackFile[],
): string {
  const lines = [`# Local Feedback (${entries.length})`];
  if (entries.length === 0) {
    lines.push("", "No matching feedback entries.");
  } else {
    lines.push(
      "",
      "| Updated | Status | Type | Project | Topic | Rev | ID | Title |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const { record } of entries) {
      lines.push(
        `| ${record.updatedAt.slice(0, 10)} | ${record.status} | ${record.type} | ${record.project} | ${record.topic} | ${record.revision} | ${record.id.slice(0, 8)} | ${record.title.replace(/\|/g, "\\|")} |`,
      );
    }
  }
  if (invalid.length > 0) {
    lines.push("", `## Invalid files (${invalid.length})`, "");
    for (const item of invalid) {
      lines.push(`- \`${item.file}\`: ${item.error}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function formatAnalysisMarkdown(report: FeedbackAnalysisReport): string {
  const lines = [
    "# Local Feedback Analysis",
    "",
    `- Matched: ${report.matchedEntries} / ${report.totalEntries} total`,
    `- Status: new=${report.byStatus.new}, watching=${report.byStatus.watching}, adopted=${report.byStatus.adopted}, dismissed=${report.byStatus.dismissed}`,
    `- Type: defect=${report.byType.defect}, practice=${report.byType.practice}`,
    `- Blocking open: ${report.blockingOpen}`,
  ];
  const versions = Object.entries(report.byKitVersion).sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  if (versions.length > 0) {
    lines.push(
      `- Kit versions: ${versions.map(([v, c]) => `${v}=${c}`).join(", ")}`,
    );
  }
  if (report.clusters.length === 0) {
    lines.push("", "No matching feedback topics.");
  } else {
    lines.push(
      "",
      "## Topics",
      "",
      "| Topic | Recommendation | Active | Distinct projects | Projects | Latest |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const c of report.clusters) {
      const projList =
        c.activeProjects.length > 0
          ? c.activeProjects.join(", ")
          : c.allProjects.join(", ");
      lines.push(
        `| ${c.topic} | ${c.recommendation} | ${c.activeEntries}/${c.totalEntries} | ${c.distinctProjects} | ${projList} | ${c.latestUpdatedAt.slice(0, 10)} |`,
      );
    }
  }
  if (report.invalid.length > 0) {
    lines.push("", `## Invalid files (${report.invalid.length})`, "");
    for (const item of report.invalid) {
      lines.push(`- \`${item.file}\`: ${item.error}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
