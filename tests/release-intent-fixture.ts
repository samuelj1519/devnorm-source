import { useHistoricalPackage } from "./kit-contract.ts";
import { afterEach } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKit } from "../src/kit/build.ts";
import {
  computeBoundVerifyKey,
  computeToolchainLockHash,
  MANDATORY_FULL_VERIFY_STEPS,
} from "../src/kit/verify.ts";
import { hashDirectory, sha256File } from "../src/shared/hash.ts";
import { gitOrThrow } from "../src/shared/git.ts";
import { fixtureJson, fixtureRuntime } from "./fixture-process.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

export const version = "8.1.0";
export const tag = "v" + version;
export const gitBin = Bun.which("git")!;
export async function fixture(
  reviewTasks?: string[],
  mode?: "historical" | "missing" | "removed",
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dn-intent-")));
  roots.push(root);
  const source = join(root, "源 '仓");
  const kit = join(root, "编译 仓");
  const s = join(root, "s.git");
  const k = join(root, "k.git");
  const env = {
    ...fixtureRuntime,
    PATH: process.env.PATH,
    HOME: root,
    TMPDIR: root,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
  };
  function git(cwd: string, ...args: string[]) {
    return gitOrThrow(args, { cwd, env }).trim();
  }
  for (const [dir, remote, name] of [
    [source, s, "upstream"],
    [kit, k, "delivery"],
  ] as const) {
    git(root, "init", "--bare", "-b", "main", remote);
    git(root, "init", "-b", "main", dir);
    git(dir, "remote", "add", name, remote);
  }
  for (const item of [
    "package.json",
    ".gitignore",
    ".bun-version",
    "bun.lock",
    "spec.lock.json",
    "spec/generated",
    "src",
    "scripts/kit",
    "kit",
    "vendor",
    "delivery/licenses",
    "standard",
    "LICENSE",
    "CODE_OF_CONDUCT.md",
    "SUPPORT.md",
    "SECURITY.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
  ])
    cpSync(join(import.meta.dir, "..", item), join(source, item), {
      recursive: true,
    });
  symlinkSync(
    join(import.meta.dir, "../node_modules"),
    join(source, "node_modules"),
    "dir",
  );
  if (mode === "historical") useHistoricalPackage(source);
  if (mode === "missing" || mode === "removed") {
    mkdirSync(join(source, ".devnorm"));
    writeFileSync(
      join(source, ".devnorm/config.json"),
      JSON.stringify({ requireReleaseReview: true }),
    );
  }
  if (reviewTasks) {
    mkdirSync(join(source, ".devnorm"));
    writeFileSync(
      join(source, ".devnorm/config.json"),
      JSON.stringify({
        releaseReview: { version, tasks: reviewTasks },
      }),
    );
  }
  git(source, "add", ".");
  git(source, "commit", "-m", "base");
  const guardBase = git(source, "rev-parse", "HEAD");
  git(source, "push", "-u", "upstream", "main");
  if (mode === "removed") git(source, "rm", ".devnorm/config.json");
  git(source, "commit", "--allow-empty", "-m", "intermediate");
  const mid = git(source, "rev-parse", "HEAD");
  git(source, "commit", "--allow-empty", "-m", "candidate");
  const sourceCommit = git(source, "rev-parse", "HEAD");
  const tree = git(source, "rev-parse", "HEAD^{tree}");
  const { buildHash } = await buildKit(source, {
    dirty: false,
    sourceCommit,
    sourceTree: tree,
    version,
  });
  const toolchainLockHash = computeToolchainLockHash(source);
  const key = computeBoundVerifyKey({
    sourceCommit,
    tree,
    toolchainLockHash,
    version,
    modeSuffix: "full:" + guardBase,
  });
  const cache = join(source, ".cache/verify");
  mkdirSync(cache, { recursive: true });
  writeFileSync(
    join(cache, key + ".json"),
    JSON.stringify({
      schemaVersion: 2,
      key,
      sourceCommit,
      tree,
      toolchainLockHash,
      version,
      guardBase,
      buildHash,
      ok: true,
      cached: false,
      cleanWorkingTree: true,
      elapsedMs: 1,
      createdAt: new Date().toISOString(),
      steps: MANDATORY_FULL_VERIFY_STEPS.map((id) => ({
        id,
        ok: true,
        exit: 0,
        elapsedMs: 1,
      })),
    }),
  );
  const args = [
    "bun",
    "run",
    "release",
    tag,
    "--kit",
    "../编译 仓",
    "--allow-local-verify",
    "--guard-base",
    guardBase,
    "--source-remote",
    "upstream",
    "--kit-remote",
    "delivery",
  ];
  const receipt = join(source, ".cache/release-intents", tag + ".json");
  const run = (
    input: string[] | string,
    ok: boolean,
    extra: Record<string, string> = {},
  ) => {
    const r = Bun.spawnSync(
      typeof input === "string" ? ["/bin/sh", "-c", input] : input,
      { cwd: source, env: { ...env, ...extra } },
    );
    return fixtureJson("release fixture", r, ok);
  };
  function failedPush(
    input: string[],
    side: "source" | "kit",
    outcome: "rejected" | "unknown" | "conflict",
    extra: Record<string, string> = {},
  ) {
    const result = run(input, false, extra);
    if (
      result?.stage !== side ||
      result[side + "Readback"]?.outcome !== outcome ||
      (side === "kit" && result.sourceReadback?.outcome !== "confirmed") ||
      !result.opId
    )
      throw new Error(
        `Expected ${side} push ${outcome}, received ` +
          JSON.stringify(result).slice(0, 2000),
      );
    return result;
  }
  const refs = (repo: string) =>
    git(repo, "for-each-ref", "--format=%(refname) %(objectname)");
  const snapshot = () => ({
    refs: [source, kit, s, k].map(refs),
    files: [source, kit].map(
      (repo) =>
        hashDirectory(
          repo,
          (rel) => !rel.startsWith(".git/") && !rel.startsWith(".cache/"),
        ).treeHash,
    ),
    index: [source, kit]
      .map((dir) => join(dir, ".git/index"))
      .map((file) => (existsSync(file) ? sha256File(file) : null)),
    intent: existsSync(receipt) ? sha256File(receipt) : null,
  });
  function shim(body: string) {
    const wrapper = join(root, "wrapped-git");
    writeFileSync(
      wrapper,
      "#!/bin/sh\nset -e\n" + body + '\nexec "' + gitBin + '" "$@"\n',
      { mode: 0o755 },
    );
    return { GIT_BIN: wrapper };
  }
  function hook(dir: string, name: string, body: string) {
    const file = join(dir, "hooks", name);
    writeFileSync(file, "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
    return file;
  }
  return {
    root,
    source,
    kit,
    s,
    k,
    git,
    guardBase,
    sourceCommit,
    tree,
    mid,
    receipt,
    args,
    run,
    failedPush,
    refs,
    snapshot,
    shim,
    hook,
  };
}
