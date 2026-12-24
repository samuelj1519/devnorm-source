import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, gitBin, tag, version } from "./release-intent-fixture.ts";

for (const competing of ["main", "tag"] as const) {
  test(
    "A2 conditional atomic push preserves concurrent " +
      competing +
      " after final query",
    async () => {
      const f = await fixture();
      const ref = competing === "main" ? "refs/heads/main" : "refs/tags/" + tag;
      const before = f.refs(f.k);
      const race = f.shim(`
if [ "$1" = push ] && [ ! -e "${f.root}/race" ]; then
  touch "${f.root}/race"
  "${gitBin}" push "${f.s}" "${f.mid}:${ref}"
fi`);
      const result = f.failedPush(f.args, "source", "conflict", race);
      expect(result.sourceReadback.outcome).toBe("conflict");
      expect(f.refs(f.s)).toBe(
        competing === "main"
          ? ref + " " + f.mid
          : "refs/heads/main " + f.guardBase + "\n" + ref + " " + f.mid,
      );
      expect(f.refs(f.k)).toBe(before);
    },
    90000,
  );
}

test("A2 simultaneous claim has one writer; confirmed rejection alone allows a retry", async () => {
  const f = await fixture();
  const competing = join(f.root, "second.json");
  const hook = f.hook(f.s, "pre-receive", "exit 1");
  for (const dir of [f.s, f.k])
    f.hook(dir, "post-receive", 'echo applied >> "$PWD/effects"');
  const race = f.shim(`
if [ "$1" = push ] && [ ! -e "${competing}" ]; then
  GIT_BIN="${gitBin}" bun run release ${tag} --kit "../编译 仓" --allow-local-verify --guard-base ${f.guardBase} --source-remote upstream --kit-remote delivery > "${competing}" || true
fi`);
  const first = f.failedPush(f.args, "source", "rejected", race);
  const other = JSON.parse(readFileSync(competing, "utf8"));
  expect(other.opId).toBe(first.opId);
  expect(other.ok).toBe(false);
  expect(other.nextAction).toBe("wait");
  expect(first.sourceReadback.outcome).toBe("rejected");
  expect(f.refs(f.s)).toBe("refs/heads/main " + f.guardBase);
  expect(f.refs(f.k)).toBe("");
  renameSync(hook, hook + ".disabled");
  const done = f.run(first.resumeArgs, true);
  expect(done.opId).toBe(first.opId);
  for (const dir of [f.s, f.k])
    expect(readFileSync(join(dir, "effects"), "utf8")).toBe("applied\n");
}, 90000);

test("A2 unproven legacy intent and unknown IDs cannot fall through to a fresh operation", async () => {
  const f = await fixture();
  const before = f.snapshot();
  expect(
    f.run(
      [...f.args, "--resume", "12345678-1234-4123-b123-123456789012"],
      false,
    ).error,
  ).toMatch(/intent|operation/i);
  expect(f.snapshot()).toEqual(before);
  mkdirSync(join(f.source, ".cache/release-intents"), { recursive: true });
  writeFileSync(
    f.receipt,
    JSON.stringify({
      tag,
      version,
      sourceDir: f.source,
      kitDir: f.kit,
      mode: "push",
      sourceCommit: f.sourceCommit,
      sourceTree: f.tree,
      guardBaseSha: f.guardBase,
      sourceRemote: "upstream",
      kitRemote: "delivery",
      sourcePushEndpoint: "local:" + f.s,
      kitPushEndpoint: "local:" + f.k,
      createdAt: new Date().toISOString(),
    }),
  );
  const old = f.snapshot();
  const blocked = f.run(f.args, false);
  expect(blocked.error).toMatch(/legacy/i);
  expect(blocked.nextAction).toBe("inspect");
  expect(f.snapshot()).toEqual(old);
  const legacy = readFileSync(f.receipt, "utf8");
  const duplicate = join(f.source, ".cache/release-intents/duplicate.json");
  writeFileSync(duplicate, legacy);
  expect(f.run(f.args, false).error).toMatch(/ambiguous/i);
  renameSync(duplicate, duplicate + ".moved");
  renameSync(f.receipt, f.receipt + ".saved");
  const done = f.run(f.args, true);
  const completed = join(f.source, ".cache/release-intents/completed");
  renameSync(join(completed, done.opId + ".json"), join(f.root, "original"));
  writeFileSync(f.receipt, legacy);
  const refs = f.snapshot().refs;
  const imported = f.run(f.args, true);
  const migrated = JSON.parse(
    readFileSync(join(completed, imported.opId + ".json"), "utf8"),
  );
  expect(migrated.legacyHash).toMatch(/^[a-f0-9]{64}$/);
  expect(migrated.source.attempts).toBe(0);
  expect(migrated.kit.attempts).toBe(0);
  expect(f.snapshot().refs).toEqual(refs);
}, 90000);

test("A2 unreachable execution keeps prepared objects and preserves Kit edits until checkout can finish", async () => {
  const f = await fixture();
  const edits = join(f.kit, "README.md");
  const stop = f.shim(`
if [ "$1" = update-ref ] && [ "$PWD" = "${f.kit}" ]; then
  "${gitBin}" "$@"
  echo editing > "${edits}"
  exit 1
fi`);
  const first = f.run([...f.args, "--local"], false, stop);
  expect(first.stage).toBe("execution");
  expect(first.opId).toBeTruthy();
  const prepared = f.git(f.kit, "rev-parse", "refs/tags/" + tag);
  expect(prepared).toBe(first.kitTagObj);
  expect(f.refs(f.source)).not.toContain("refs/tags/" + tag);
  const conflict = f.run(first.resumeArgs, false);
  expect(conflict.opId).toBe(first.opId);
  expect(readFileSync(edits, "utf8")).toBe("editing\n");
  expect(f.refs(f.source)).not.toContain("refs/tags/" + tag);
  renameSync(edits, join(f.root, "saved-notes"));
  const done = f.run(first.resumeArgs, true);
  expect(done.kitTagObj).toBe(prepared);
  expect(f.git(f.kit, "status", "--porcelain")).toBe("");
  expect(f.refs(f.k)).toBe("");
}, 90000);

test("a local subdirectory is never redirected to its parent Git repository", async () => {
  const f = await fixture();
  const subdir = join(f.s, "ordinary-directory");
  mkdirSync(subdir);
  f.git(f.source, "remote", "set-url", "upstream", subdir);
  const before = f.snapshot();
  const result = f.run([...f.args, "--dry-run"], false);
  expect(result.ok).toBe(false);
  expect(f.snapshot()).toEqual(before);
}, 30000);
