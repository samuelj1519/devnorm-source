import type { DiffSnapshot } from "./ai-antipatterns.ts";

export type SecretRuleId =
  | "aws-access-key"
  | "github-token"
  | "ai-api-key"
  | "private-key-header"
  | "private-local-path";

export interface SecretFinding {
  rule: SecretRuleId;
  file: string;
  line: number;
  matchPreview: string; // REDACTED: never echo full raw secret
  detail: string;
}

export interface SecretScanOptions {
  enabled?: boolean | undefined; // default true
  allowPaths?: string[] | undefined; // Bun.Glob patterns
  allowPatterns?: string[] | undefined; // regex strings
}

export type ScopeRuleId = "out-of-scope-path" | "max-files-exceeded";

export interface ScopeGuardOptions {
  allowPaths?: string[] | undefined; // Bun.Glob patterns
  maxFiles?: number | undefined;
}

export interface ScopeViolation {
  rule: ScopeRuleId;
  file?: string | undefined;
  detail: string;
}

export const MAX_SCAN_BYTES = 1024 * 1024; // 1 MiB
const MAX_LCS_CELLS = 2_000_000;

const GENERIC_PATH_PLACEHOLDERS = new Set([
  "name",
  "user",
  "username",
  "example",
  "alice",
  "bob",
  "runner",
  "ci",
  "vscode",
  "node",
  "root",
  "test",
  "demo",
]);

export interface AddedLine {
  line: number; // 1-based line number in `after`
  text: string;
}

function splitLinesNormalized(text: string): string[] {
  return text.split("\n").map((line) => line.replace(/\r$/, ""));
}

/**
 * Compute 1-based added lines in `after` relative to `before`.
 * Uses exact prefix/suffix trimming + LCS DP within budget, with a deterministic
 * multiset fallback for very large diffs.
 */
export function getAddedLines(
  before: string | null,
  after: string,
): AddedLine[] {
  const afterLines = splitLinesNormalized(after);
  if (before === null) {
    return afterLines.map((text, idx) => ({ line: idx + 1, text }));
  }
  if (before === after) return [];
  const beforeLines = splitLinesNormalized(before);

  let prefix = 0;
  const minLen = Math.min(beforeLines.length, afterLines.length);
  while (prefix < minLen && beforeLines[prefix] === afterLines[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] ===
      afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midBefore = beforeLines.slice(prefix, beforeLines.length - suffix);
  const midAfter = afterLines.slice(prefix, afterLines.length - suffix);
  if (midAfter.length === 0) return [];
  if (midBefore.length === 0) {
    return midAfter.map((text, i) => ({ line: prefix + i + 1, text }));
  }

  const m = midBefore.length;
  const n = midAfter.length;
  if (m * n <= MAX_LCS_CELLS) {
    const stride = n + 1;
    const dp = new Int32Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i--) {
      const bi = midBefore[i]!;
      const row = i * stride;
      const nextRow = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j--) {
        if (bi === midAfter[j]!) {
          dp[row + j] = dp[nextRow + j + 1]! + 1;
        } else {
          const down = dp[nextRow + j]!;
          const right = dp[row + j + 1]!;
          dp[row + j] = down >= right ? down : right;
        }
      }
    }
    const added: AddedLine[] = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + j + 1]!) {
        i++;
      } else {
        added.push({ line: prefix + j + 1, text: midAfter[j]! });
        j++;
      }
    }
    while (j < n) {
      added.push({ line: prefix + j + 1, text: midAfter[j]! });
      j++;
    }
    return added;
  }

  // Bounded multiset fallback for very large changed regions
  const counts = new Map<string, number>();
  for (const line of midBefore) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const added: AddedLine[] = [];
  for (let j = 0; j < n; j++) {
    const line = midAfter[j]!;
    const remaining = counts.get(line) ?? 0;
    if (remaining > 0) counts.set(line, remaining - 1);
    else added.push({ line: prefix + j + 1, text: line });
  }
  return added;
}

/**
 * Check for an inline suppression comment with a non-empty reason on the same
 * or immediately preceding line: `devnorm-ignore: <rule> <reason>`.
 */
export function hasInlineIgnore(
  allLines: ReadonlyArray<string>,
  lineNumber: number,
  allowedRules: ReadonlySet<string>,
): boolean {
  const candidates = [allLines[lineNumber - 1], allLines[lineNumber - 2]];
  for (const raw of candidates) {
    if (!raw) continue;
    const match =
      /(?:\/\/|\/\*|<!--|(?:^|[\s;})])(?:#|--))[ \t]*devnorm-ignore:[ \t]*([a-z0-9-]+)(?:[ \t]+(.*))?$/i.exec(
        raw,
      );
    if (!match) continue;
    const rule = match[1]!.toLowerCase();
    if (!allowedRules.has(rule)) continue;
    const reason = (match[2] ?? "").replace(/(?:\*\/|-->)\s*$/, "").trim();
    if (reason.length > 0) return true;
  }
  return false;
}

export function isBinaryOrTooLarge(text: string): boolean {
  if (text.includes("\0")) return true;
  return Buffer.byteLength(text, "utf8") > MAX_SCAN_BYTES;
}

function redactToken(raw: string): string {
  if (raw.length <= 8) return "***";
  return `${raw.slice(0, 4)}...${raw.slice(-4)}`;
}

function normalizePath(file: string): string {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}

function compileGlobs(patterns: ReadonlyArray<string> | undefined): Bun.Glob[] {
  if (!patterns || patterns.length === 0) return [];
  return patterns.map((p) => new Bun.Glob(p));
}

function compileRegexes(patterns: ReadonlyArray<string> | undefined): RegExp[] {
  if (!patterns || patterns.length === 0) return [];
  return patterns.map((p) => new RegExp(p));
}

function isPlaceholderUser(rawName: string): boolean {
  const trimmed = rawName.trim();
  if (!trimmed) return true;
  if (
    trimmed.startsWith("<") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("${") ||
    trimmed.startsWith("[") ||
    trimmed.endsWith(">")
  ) {
    return true;
  }
  return GENERIC_PATH_PLACEHOLDERS.has(trimmed.toLowerCase());
}

const AWS_ACCESS_KEY_RE = /\b(?:AKIA|ASIA|AROA|AIDA)[0-9A-Z]{16}\b/g;
const GITHUB_CLASSIC_RE = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/g;
const GITHUB_FINE_RE = /\bgithub_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}\b/g;
const ANTHROPIC_KEY_RE = /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{24,}\b/g;
const OPENAI_KEY_RE = /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}\b/g;
const GOOGLE_KEY_RE = /\bAIza[0-9A-Za-z_-]{35}\b/g;
const PRIVATE_KEY_HEADER_RE = /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE KEY-----/g;
const UNIX_HOME_PATH_RE =
  /(?<![A-Za-z0-9_.-])\/(Users|home)\/([^/\s"'`()[\]{}$,;:=]+)\//g;
const WIN_HOME_PATH_RE =
  /\b([A-Za-z]):\\{1,2}Users\\{1,2}([^\\\s"'`<>()[\]{}$,;:=]+)\\{1,2}/g;
const TILDE_SSH_RE = /(?<![A-Za-z0-9_.-])~[\\/]\.ssh(?=[\\/"'`),;:\s]|$)/g;

interface RawLineMatch {
  rule: SecretRuleId;
  matchPreview: string;
  detail: string;
  start: number;
  end: number;
}

function scanLine(line: string, allowPatterns: RegExp[]): RawLineMatch[] {
  if (allowPatterns.some((re) => re.test(line))) return [];
  const matches: RawLineMatch[] = [];
  const covered: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) =>
    covered.some(([s, e]) => start < e && end > s);

  const pushMatch = (
    rule: SecretRuleId,
    start: number,
    end: number,
    matchPreview: string,
    detail: string,
  ) => {
    if (overlaps(start, end)) return;
    covered.push([start, end]);
    matches.push({ rule, matchPreview, detail, start, end });
  };

  for (const re of [AWS_ACCESS_KEY_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      pushMatch(
        "aws-access-key",
        m.index,
        m.index + m[0].length,
        redactToken(m[0]),
        "Possible AWS access key detected on added line.",
      );
    }
  }

  for (const re of [GITHUB_FINE_RE, GITHUB_CLASSIC_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      pushMatch(
        "github-token",
        m.index,
        m.index + m[0].length,
        redactToken(m[0]),
        "Possible GitHub token detected on added line.",
      );
    }
  }

  for (const re of [ANTHROPIC_KEY_RE, OPENAI_KEY_RE, GOOGLE_KEY_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      pushMatch(
        "ai-api-key",
        m.index,
        m.index + m[0].length,
        redactToken(m[0]),
        "Possible AI/cloud API key detected on added line.",
      );
    }
  }

  PRIVATE_KEY_HEADER_RE.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = PRIVATE_KEY_HEADER_RE.exec(line)) !== null) {
    pushMatch(
      "private-key-header",
      pm.index,
      pm.index + pm[0].length,
      "-----BEGIN ... PRIVATE KEY-----",
      "PEM private key header detected on added line.",
    );
  }

  UNIX_HOME_PATH_RE.lastIndex = 0;
  let um: RegExpExecArray | null;
  while ((um = UNIX_HOME_PATH_RE.exec(line)) !== null) {
    const root = um[1]!;
    const user = um[2]!;
    if (isPlaceholderUser(user)) continue;
    pushMatch(
      "private-local-path",
      um.index,
      um.index + um[0].length,
      `/${root}/<redacted>/`,
      "Private local home directory path detected on added line.",
    );
  }

  WIN_HOME_PATH_RE.lastIndex = 0;
  let wm: RegExpExecArray | null;
  while ((wm = WIN_HOME_PATH_RE.exec(line)) !== null) {
    const drive = wm[1]!;
    const user = wm[2]!;
    if (isPlaceholderUser(user)) continue;
    pushMatch(
      "private-local-path",
      wm.index,
      wm.index + wm[0].length,
      `${drive}:\\Users\\<redacted>\\`,
      "Private Windows user directory path detected on added line.",
    );
  }

  TILDE_SSH_RE.lastIndex = 0;
  let sm: RegExpExecArray | null;
  while ((sm = TILDE_SSH_RE.exec(line)) !== null) {
    pushMatch(
      "private-local-path",
      sm.index,
      sm.index + sm[0].length,
      "~" + "/.ssh",
      "Private SSH directory path detected on added line.",
    );
  }

  return matches;
}

export function scanSecretsAndPrivatePaths(
  pairs: ReadonlyArray<DiffSnapshot>,
  opts?: SecretScanOptions,
): SecretFinding[] {
  if (opts?.enabled === false) return [];
  const allowGlobs = compileGlobs(opts?.allowPaths);
  const allowPatterns = compileRegexes(opts?.allowPatterns);
  const findings: SecretFinding[] = [];

  for (const pair of pairs) {
    if (pair.status.startsWith("D") || pair.after === null) continue;
    const normalized = normalizePath(pair.file);
    if (allowGlobs.some((g) => g.match(normalized))) continue;
    if (isBinaryOrTooLarge(pair.after)) continue;

    const allLines = splitLinesNormalized(pair.after);
    const added = getAddedLines(pair.before, pair.after);
    for (const { line, text } of added) {
      const lineMatches = scanLine(text, allowPatterns);
      for (const m of lineMatches) {
        if (hasInlineIgnore(allLines, line, new Set(["secret-scan", m.rule]))) {
          continue;
        }
        findings.push({
          rule: m.rule,
          file: pair.file,
          line,
          matchPreview: m.matchPreview,
          detail: m.detail,
        });
      }
    }
  }

  return findings;
}

export function evaluateScopeGuard(
  changedFiles: ReadonlyArray<string>,
  opts?: ScopeGuardOptions,
): ScopeViolation[] {
  if (!opts) return [];
  const unique = [...new Set(changedFiles.map(normalizePath).filter(Boolean))];
  const violations: ScopeViolation[] = [];

  const allowGlobs = compileGlobs(opts.allowPaths);
  if (allowGlobs.length > 0) {
    for (const file of unique) {
      if (!allowGlobs.some((g) => g.match(file))) {
        violations.push({
          rule: "out-of-scope-path",
          file,
          detail: `File '${file}' is outside configured scopeGuard.allowPaths.`,
        });
      }
    }
  }

  if (opts.maxFiles !== undefined && unique.length > opts.maxFiles) {
    violations.push({
      rule: "max-files-exceeded",
      detail: `Changed ${unique.length} files, exceeding scopeGuard.maxFiles budget of ${opts.maxFiles}.`,
    });
  }

  return violations;
}
