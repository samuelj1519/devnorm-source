import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

const FALLBACK_GIT_PATHS = [
  process.env.GIT_BIN,
  "/opt/homebrew/bin/git",
  "/usr/local/bin/git",
  "/usr/bin/git",
].filter((p): p is string => Boolean(p));

let cachedGitBin: string | null = null;

/**
 * Resolve git binary robustly without failing on Bun.which("git") sandbox cwd bugs.
 */
export function resolveGitBin(): string {
  if (cachedGitBin) return cachedGitBin;
  for (const candidate of FALLBACK_GIT_PATHS) {
    if (existsSync(candidate)) {
      cachedGitBin = candidate;
      return candidate;
    }
  }
  const probe = spawnSync("git", ["--version"], { encoding: "utf8" });
  if (probe.status === 0) {
    cachedGitBin = "git";
    return "git";
  }
  throw new Error(
    "Existing Git is required; nothing is installed automatically.",
  );
}

type GitOptions = {
  cwd?: string;
  input?: string | Uint8Array;
  env?: NodeJS.ProcessEnv;
};

function runGit(args: string[], opts: GitOptions) {
  const command = resolveGitBin();
  const options = {
    cwd: opts.cwd,
    input: opts.input,
    env: opts.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  };
  if (process.platform !== "darwin") return spawnSync(command, args, options);

  // On macOS Bun 1.3.11 can lose a short pipe write even with exit 0.
  // Capture once, including binary output. Replaying Git could repeat a write.
  const file = path.join(tmpdir(), "dn-git-" + randomUUID());
  const fd = openSync(file, "wx+", 0o600);
  try {
    unlinkSync(file);
    const result = spawnSync(command, args, {
      ...options,
      stdio: ["pipe", fd, "pipe"],
    });
    if (result.error) throw result.error;
    const { size } = fstatSync(fd);
    if (size > options.maxBuffer)
      throw Object.assign(new Error("Git stdout exceeded maxBuffer"), {
        code: "ENOBUFS",
      });
    const stdout = Buffer.allocUnsafe(size);
    for (let offset = 0; offset < size;) {
      const n = readSync(fd, stdout, offset, size - offset, offset);
      if (!n) throw new Error("Incomplete Git stdout");
      offset += n;
    }
    return { ...result, stdout };
  } finally {
    closeSync(fd);
  }
}

export function git(args: string[], opts: GitOptions = {}): ExecResult {
  const res = runGit(args, opts);
  return {
    code: res.status ?? 1,
    stdout: res.stdout?.toString("utf8") ?? "",
    stderr: [
      res.stderr?.toString("utf8"),
      res.signal && "git terminated by " + res.signal,
      res.error &&
        ((res.error as NodeJS.ErrnoException).code ?? res.error.name),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function gitOrThrow(args: string[], opts: GitOptions = {}): string {
  const r = git(args, opts);
  if (r.code !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed (exit ${r.code}): ${r.stderr.trim() || r.stdout.trim()}`,
    );
  }
  return r.stdout;
}

export function gitBuffer(
  args: string[],
  opts: { cwd?: string; input?: Buffer | Uint8Array } = {},
): Buffer {
  const res = runGit(args, opts);
  if (res.error) throw res.error;
  if ((res.status ?? 1) !== 0) {
    const err = res.stderr
      ? res.stderr.toString("utf8").trim()
      : String(res.error ?? "unknown");
    throw new Error(
      `git ${args.join(" ")} failed (exit ${res.status}): ${err}`,
    );
  }
  return res.stdout ?? Buffer.alloc(0);
}

/** Read immutable blobs in request order. No paths are sent through a line-oriented protocol. */
export function readGitBlobs(cwd: string, oids: Iterable<string>) {
  const blobs = new Map<string, Buffer>();
  function read(ids: string[]) {
    if (!ids.length) return;
    let batch: Buffer;
    try {
      batch = gitBuffer(["cat-file", "--batch", "--buffer"], {
        cwd,
        input: Buffer.from(ids.join("\n") + "\n"),
      });
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOBUFS" ||
        ids.length === 1
      )
        throw error;
      const mid = Math.floor(ids.length / 2);
      read(ids.slice(0, mid));
      read(ids.slice(mid));
      return;
    }
    let offset = 0;
    for (const id of ids) {
      const end = batch.indexOf(10, offset);
      const [sha, type, rawSize] = batch
        .toString("ascii", offset, end)
        .split(" ");
      const size = Number(rawSize);
      const start = end + 1;
      if (
        end < offset ||
        sha !== id ||
        type !== "blob" ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        batch[start + size] !== 10
      )
        throw new Error("Invalid Git blob response for " + id);
      blobs.set(id, batch.subarray(start, start + size));
      offset = start + size + 1;
    }
    if (offset !== batch.length)
      throw new Error("Unexpected extra Git blob data");
  }
  read([...new Set(oids)]);
  return blobs;
}

/** One record per detected rename, but both paths contribute policy facts. */
export function diffScope(cwd: string, base: string) {
  const diff = git(
    ["diff", "--no-relative", "--name-status", "-M", "-z", base, "--"],
    { cwd },
  );
  const fields = diff.stdout.split("\0");
  const files = new Set<string>();
  let count = 0;
  for (let i = 0; i < fields.length - 1;) {
    const status = fields[i++]!;
    const paths = /^[RC]/.test(status) ? 2 : 1;
    for (let n = 0; n < paths; n++) {
      const file = fields[i++];
      if (!file)
        return { ok: false as const, error: "Incomplete Git path record" };
      files.add(file);
    }
    count++;
  }
  return diff.code === 0
    ? { ok: true as const, files, count }
    : { ok: false as const, error: diff.stderr.trim() };
}

export function getHeadCommit(cwd: string): string {
  return gitOrThrow(["rev-parse", "HEAD"], { cwd }).trim();
}

export function getHeadTree(cwd: string): string {
  return gitOrThrow(["rev-parse", "HEAD^{tree}"], { cwd }).trim();
}

export function getStagedTree(cwd: string): string {
  const wt = git(["write-tree"], { cwd });
  if (wt.code === 0 && wt.stdout.trim()) {
    return wt.stdout.trim();
  }
  // Read-only sandbox fallback (no `.git/index.lock` write required):
  // when staged index is empty, equals HEAD^{tree}; otherwise deterministic hash of HEAD^{tree} + staged diff.
  const headTree = getHeadTree(cwd);
  const cachedDiff = git(["diff", "--cached", "--binary"], { cwd });
  if (cachedDiff.code === 0 && cachedDiff.stdout === "") {
    return headTree;
  }
  const { createHash } = require("node:crypto") as typeof import("node:crypto");
  return createHash("sha256")
    .update(headTree)
    .update("\0")
    .update(cachedDiff.stdout)
    .digest("hex");
}

export function isCleanWorkingTree(cwd: string): boolean {
  return gitOrThrow(["status", "--porcelain"], { cwd }).trim() === "";
}

/**
 * Resolve the canonical Git worktree root for `cwd` (or `null` if outside a Git repo).
 */
export function resolveGitRepoRoot(cwd: string): string | null {
  const r = git(["rev-parse", "--show-toplevel"], { cwd });
  if (r.code !== 0) return null;
  const raw = r.stdout.trim();
  if (!raw) return null;
  try {
    return realpathSync(raw);
  } catch {
    return path.resolve(raw);
  }
}

/**
 * Resolve the actual push URL for a Git remote (honoring `remote.<name>.pushurl`).
 * Fails closed when multiple push URLs are configured so readback cannot silently
 * confirm only one destination or read from a separate fetch URL.
 */
export function resolvePushRemoteUrl(
  cwd: string,
  remote: string,
):
  | { ok: true; url: string }
  | { ok: false; error: string; urls?: string[] | undefined } {
  const res = git(["remote", "get-url", "--push", "--all", remote], { cwd });
  if (res.code !== 0) {
    if (
      remote.includes("://") ||
      remote.startsWith("/") ||
      remote.startsWith(".") ||
      remote.includes(":")
    ) {
      return { ok: true, url: remote };
    }
    return {
      ok: false,
      error: res.stderr.trim() || `remote-not-found:${remote}`,
    };
  }
  const urls = [
    ...new Set(
      res.stdout
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (urls.length === 0) {
    return { ok: false, error: `empty-push-url:${remote}` };
  }
  if (urls.length > 1) {
    return {
      ok: false,
      error: "multiple-push-urls-unsupported",
      urls,
    };
  }
  return { ok: true, url: urls[0]! };
}
