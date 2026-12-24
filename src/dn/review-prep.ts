import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { runGitTestGuard } from "../guard/test-guard.ts";
import { git, isCleanWorkingTree, resolveGitRepoRoot } from "../shared/git.ts";
import { loadProjectConfig } from "./gates.ts";
import { EMPTY_TREE_SHA } from "./verify.ts";

const SENSITIVE_PATH_PATTERNS: Array<{ re: RegExp; signal: string }> = [
  { re: /^src\/spec\//, signal: "touches-spec-rules" },
  { re: /^standard\//, signal: "touches-standard" },
  {
    re: /(^|\/)(auth|permission|security|guard|policy|migration|schema)/i,
    signal: "touches-boundary-or-migration",
  },
  {
    re: /^(package\.json|bun\.lock|\.github\/)/,
    signal: "touches-deps-or-ci",
  },
];

function canonicalizePath(target: string): string {
  const abs = path.resolve(target);
  const tail: string[] = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  let base = cur;
  try {
    base = realpathSync(cur);
  } catch {
    base = cur;
  }
  return tail.length > 0 ? path.join(base, ...tail) : base;
}

function isSameOrAncestor(candidate: string, target: string): boolean {
  const rel = path.relative(candidate, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function listWorktrees(repoRoot: string): string[] {
  const res = git(["worktree", "list", "--porcelain"], { cwd: repoRoot });
  if (res.code !== 0) return [];
  const paths: string[] = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      const raw = line.slice("worktree ".length).trim();
      if (raw) {
        try {
          paths.push(realpathSync(raw));
        } catch {
          paths.push(path.resolve(raw));
        }
      }
    }
  }
  return paths;
}

function validateOutDir(
  repoRoot: string,
  rawOut: string,
): { ok: true; outDir: string } | { ok: false; error: string } {
  const outAbs = path.resolve(rawOut);
  const canonOut = canonicalizePath(outAbs);
  const canonRoot = canonicalizePath(repoRoot);
  const canonHome = canonicalizePath(homedir());
  const fsRoot = path.parse(canonOut).root;

  if (canonOut === fsRoot) {
    return { ok: false, error: `unsafe-out-dir: filesystem root ${outAbs}` };
  }
  if (canonOut === canonHome) {
    return { ok: false, error: `unsafe-out-dir: home directory ${outAbs}` };
  }
  if (isSameOrAncestor(canonOut, canonRoot)) {
    return {
      ok: false,
      error: `unsafe-out-dir: cannot be repoRoot or its ancestor ${outAbs}`,
    };
  }
  if (canonOut.split(path.sep).includes(".git")) {
    return { ok: false, error: `unsafe-out-dir: inside .git ${outAbs}` };
  }
  try {
    const st = lstatSync(outAbs);
    if (st.isSymbolicLink()) {
      return {
        ok: false,
        error: `unsafe-out-dir: path is a symlink ${outAbs}`,
      };
    }
    return { ok: false, error: `out-dir-already-exists: ${outAbs}` };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      return { ok: false, error: `unsafe-out-dir: ${outAbs}` };
    }
  }
  return { ok: true, outDir: outAbs };
}

function resolveDefaultBase(repoRoot: string, candidateSha: string): string {
  for (const ref of ["origin/main", "main", "master"]) {
    const res = git(["rev-parse", "--verify", `${ref}^{commit}`], {
      cwd: repoRoot,
    });
    if (res.code === 0) {
      const sha = res.stdout.trim();
      if (sha && sha !== candidateSha) return sha;
    }
  }
  const parent = git(["rev-parse", "--verify", `${candidateSha}^`], {
    cwd: repoRoot,
  });
  if (parent.code === 0 && parent.stdout.trim()) {
    return parent.stdout.trim();
  }
  return EMPTY_TREE_SHA;
}

function parseDiffSummary(
  repoRoot: string,
  baseSha: string,
  candidateSha: string,
): {
  fileCount: number;
  insertions: number;
  deletions: number;
  files: Array<{ status: string; path: string }>;
} {
  const nsRes = git(["diff", "--name-status", baseSha, candidateSha], {
    cwd: repoRoot,
  });
  const files: Array<{ status: string; path: string }> = [];
  if (nsRes.code === 0 && nsRes.stdout.trim()) {
    for (const line of nsRes.stdout.trim().split(/\r?\n/)) {
      const parts = line.split("\t");
      if (parts.length >= 2) {
        files.push({
          status: parts[0]!,
          path: parts[parts.length - 1]!,
        });
      }
    }
  }
  const numRes = git(["diff", "--numstat", baseSha, candidateSha], {
    cwd: repoRoot,
  });
  let insertions = 0;
  let deletions = 0;
  if (numRes.code === 0 && numRes.stdout.trim()) {
    for (const line of numRes.stdout.trim().split(/\r?\n/)) {
      const [ins, del] = line.split("\t");
      const nIns = Number(ins);
      const nDel = Number(del);
      if (Number.isFinite(nIns)) insertions += nIns;
      if (Number.isFinite(nDel)) deletions += nDel;
    }
  }
  return {
    fileCount: files.length,
    insertions,
    deletions,
    files,
  };
}

function attachNodeModules(repoRoot: string, worktreePath: string): void {
  const srcNm = path.join(repoRoot, "node_modules");
  const dstNm = path.join(worktreePath, "node_modules");
  if (!existsSync(srcNm) || existsSync(dstNm)) return;
  const cloned =
    process.platform === "darwin" &&
    spawnSync("cp", ["-cR", srcNm, dstNm]).status === 0;
  if (!cloned) {
    if (existsSync(dstNm)) rmSync(dstNm, { recursive: true, force: true });
    symlinkSync(srcNm, dstNm);
  }
}

export function prepReviewWorktree(opts: {
  cwd: string;
  base?: string | undefined;
  candidate?: string | undefined;
  out?: string | undefined;
}) {
  const repoRoot = resolveGitRepoRoot(opts.cwd);
  if (!repoRoot) {
    return {
      ok: false as const,
      error: `not-a-git-repo:${opts.cwd}`,
      exitCode: 1,
    };
  }
  const candRef = opts.candidate ?? "HEAD";
  const candRes = git(["rev-parse", "--verify", `${candRef}^{commit}`], {
    cwd: repoRoot,
  });
  if (candRes.code !== 0 || !candRes.stdout.trim()) {
    return {
      ok: false as const,
      error: `invalid-candidate:${candRef}`,
      exitCode: 2,
    };
  }
  const candidateSha = candRes.stdout.trim();
  const treeRes = git(["rev-parse", "--verify", `${candidateSha}^{tree}`], {
    cwd: repoRoot,
  });
  const candidateTree = treeRes.code === 0 ? treeRes.stdout.trim() : null;

  let baseSha: string;
  if (opts.base) {
    const baseRes = git(["rev-parse", "--verify", `${opts.base}^{commit}`], {
      cwd: repoRoot,
    });
    if (baseRes.code !== 0 || !baseRes.stdout.trim()) {
      // Allow raw tree SHA (e.g. EMPTY_TREE_SHA)
      const treeCheck = git(["rev-parse", "--verify", `${opts.base}^{tree}`], {
        cwd: repoRoot,
      });
      if (treeCheck.code !== 0 || !treeCheck.stdout.trim()) {
        return {
          ok: false as const,
          error: `invalid-base:${opts.base}`,
          exitCode: 2,
        };
      }
      baseSha = treeCheck.stdout.trim();
    } else {
      baseSha = baseRes.stdout.trim();
    }
  } else {
    baseSha = resolveDefaultBase(repoRoot, candidateSha);
  }

  let worktreePath: string;
  if (opts.out) {
    const checked = validateOutDir(repoRoot, opts.out);
    if (!checked.ok) {
      return { ok: false as const, error: checked.error, exitCode: 2 };
    }
    worktreePath = checked.outDir;
  } else {
    const parent = mkdtempSync(path.join(tmpdir(), "devnorm-review-"));
    // Remove empty placeholder dir so `git worktree add` creates a fresh non-existing path
    rmSync(parent, { recursive: true, force: true });
    worktreePath = parent;
  }

  const addRes = git(
    ["worktree", "add", "--detach", worktreePath, candidateSha],
    { cwd: repoRoot },
  );
  if (addRes.code !== 0) {
    return {
      ok: false as const,
      error: `worktree-add-failed:${(addRes.stderr || addRes.stdout).trim().slice(0, 300)}`,
      exitCode: 1,
    };
  }
  attachNodeModules(repoRoot, worktreePath);

  const realWt = realpathSync(worktreePath);
  const allWorktrees = listWorktrees(repoRoot);
  const realRoot = realpathSync(repoRoot);
  const overlappingWorktrees = allWorktrees.filter(
    (wt) => wt !== realRoot && wt !== realWt,
  );
  const authorWorktreeDirty = !isCleanWorkingTree(repoRoot);
  const diffSummary = parseDiffSummary(repoRoot, baseSha, candidateSha);

  const riskSignals: string[] = [];
  if (diffSummary.fileCount > 12) {
    riskSignals.push(`large-diff:${diffSummary.fileCount}-files`);
  }
  for (const f of diffSummary.files) {
    for (const p of SENSITIVE_PATH_PATTERNS) {
      if (p.re.test(f.path)) {
        riskSignals.push(`${p.signal}:${f.path}`);
      }
    }
  }

  const cfg = loadProjectConfig(repoRoot);
  const guard = runGitTestGuard({
    cwd: repoRoot,
    mode: "range",
    base: baseSha,
    head: candidateSha,
    allowFile: cfg?.allowFile,
  });

  return {
    ok: true as const,
    action: "prep" as const,
    repoRoot,
    worktreePath: realWt,
    baseSha,
    candidateSha,
    candidateTree,
    authorWorktreeDirty,
    overlappingWorktrees,
    diffSummary,
    riskSignals: [...new Set(riskSignals)],
    guard,
    cleanupCmd: `dn review prep --cleanup ${JSON.stringify(realWt)}`,
  };
}

export function cleanupReviewWorktree(opts: {
  cwd: string;
  targetPath: string;
}):
  | { ok: true; action: "cleanup"; removed: string }
  | { ok: false; error: string; exitCode: number } {
  const repoRoot = resolveGitRepoRoot(opts.cwd);
  if (!repoRoot) {
    return { ok: false, error: `not-a-git-repo:${opts.cwd}`, exitCode: 1 };
  }
  if (!existsSync(opts.targetPath)) {
    return {
      ok: false,
      error: `worktree-not-found:${opts.targetPath}`,
      exitCode: 2,
    };
  }
  let targetReal: string;
  try {
    targetReal = realpathSync(opts.targetPath);
  } catch {
    return {
      ok: false,
      error: `invalid-worktree-path:${opts.targetPath}`,
      exitCode: 2,
    };
  }

  const worktrees = listWorktrees(repoRoot);
  if (worktrees.length === 0) {
    return { ok: false, error: "worktree-list-failed", exitCode: 1 };
  }
  const mainWorktree = worktrees[0]!;
  if (targetReal === mainWorktree) {
    return {
      ok: false,
      error: `refusing-to-remove-main-worktree:${targetReal}`,
      exitCode: 2,
    };
  }
  if (!worktrees.slice(1).includes(targetReal)) {
    return {
      ok: false,
      error: `not-a-linked-worktree:${targetReal}`,
      exitCode: 2,
    };
  }

  const rmRes = git(["worktree", "remove", "--force", targetReal], {
    cwd: repoRoot,
  });
  if (rmRes.code !== 0) {
    return {
      ok: false,
      error: `worktree-remove-failed:${(rmRes.stderr || rmRes.stdout).trim().slice(0, 300)}`,
      exitCode: 1,
    };
  }
  return { ok: true, action: "cleanup", removed: targetReal };
}
