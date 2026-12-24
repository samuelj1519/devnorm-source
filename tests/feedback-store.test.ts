import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKit } from "../src/kit/build.ts";
import {
  analyzeFeedback,
  exportPublicFeedback,
  parseDnFeedbackDraft,
  parseFeedbackMarkdown,
  readFeedbackStore,
  saveFeedback,
  serializeFeedbackRecord,
  updateFeedback,
} from "../src/maintainers/feedback-store.ts";

const repoRoot = join(import.meta.dir, "..");
const cliPath = join(repoRoot, "scripts/maintainers/feedback.ts");

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), "dn-feedback-store-"));
  return {
    root,
    dir: join(root, "feedback"),
    [Symbol.dispose]: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("interop with dn health feedback JSON and Markdown drafts (with and without --finding)", () => {
  using box = makeSandbox();
  const stateDir = join(box.root, "state");
  mkdirSync(stateDir, { recursive: true });
  const dbPath = join(stateDir, "state.sqlite");
  const db = new Database(dbPath);
  try {
    db.exec(`PRAGMA user_version=7;
      CREATE TABLE health_findings(id TEXT PRIMARY KEY, summary TEXT, issue_class TEXT, is_blocker INTEGER, resolved INTEGER);
      INSERT INTO health_findings VALUES('F1','private summary','once',1,0);`);
  } finally {
    db.close();
  }

  const runDn = (...args: string[]) => {
    const r = spawnSync(
      process.execPath,
      [
        "--no-install",
        join(repoRoot, "src/dn/cli.ts"),
        "health",
        "feedback",
        ...args,
      ],
      {
        cwd: box.root,
        env: { ...process.env, DEVNORM_STATE_DIR: stateDir },
        encoding: "utf8",
      },
    );
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  // 1. JSON with --finding
  const jsonFinding = runDn("--finding", "F1", "--format", "json");
  expect(jsonFinding.exitCode).toBe(0);
  const parsedJsonFinding = parseDnFeedbackDraft(jsonFinding.stdout);
  expect(parsedJsonFinding.type).toBe("defect");
  expect(parsedJsonFinding.blocking).toBe(true);
  expect(parsedJsonFinding.resolved).toBe(false);
  expect(parsedJsonFinding.kitVersion).toBeNull();

  const saved1 = saveFeedback({
    dir: box.dir,
    project: "alpha",
    slug: "finding-json",
    draft: parsedJsonFinding,
    context: "Synthetic context",
    now: new Date("2026-12-20T10:00:00.000Z"),
  });
  expect(saved1.record).toMatchObject({
    formatVersion: 1,
    id: parsedJsonFinding.id,
    revision: 1,
    type: "defect",
    status: "new",
    project: "alpha",
    topic: "finding-json",
    blocking: true,
    resolved: false,
    kitVersion: null,
    dnVersion: parsedJsonFinding.dnVersion,
    context: "Synthetic context",
  });

  // 2. Markdown with --finding
  const mdFinding = runDn("--finding", "F1", "--format", "md");
  expect(mdFinding.exitCode).toBe(0);
  const parsedMdFinding = parseDnFeedbackDraft(mdFinding.stdout);
  expect(parsedMdFinding.type).toBe("defect");
  expect(parsedMdFinding.blocking).toBe(true);
  expect(parsedMdFinding.resolved).toBe(false);
  expect(parsedMdFinding.kitVersion).toBeNull();
  expect(parsedMdFinding.context).toBe("");

  const saved2 = saveFeedback({
    dir: box.dir,
    project: "alpha",
    slug: "finding-md",
    draft: parsedMdFinding,
    now: new Date("2026-12-21T10:00:00.000Z"),
  });
  expect(saved2.record.id).toBe(parsedMdFinding.id!);
  expect(saved2.record.blocking).toBe(true);
  expect(saved2.record.resolved).toBe(false);

  // 3. Markdown without --finding (practice)
  const mdPractice = runDn("--format", "md");
  expect(mdPractice.exitCode).toBe(0);
  const parsedMdPractice = parseDnFeedbackDraft(mdPractice.stdout);
  expect(parsedMdPractice.type).toBe("practice");
  expect(parsedMdPractice.blocking).toBeUndefined();
  expect(parsedMdPractice.resolved).toBeUndefined();

  const saved3 = saveFeedback({
    dir: box.dir,
    project: "beta",
    slug: "practice-md",
    draft: parsedMdPractice,
    now: new Date("2026-12-22T10:00:00.000Z"),
  });
  expect(saved3.record.type).toBe("practice");
  expect(saved3.record.blocking).toBeNull();
  expect(saved3.record.resolved).toBeNull();
  expect(saved3.record.kitVersion).toBeNull();

  // Verify round-trip read from disk
  const snapshot = readFeedbackStore(box.dir);
  expect(snapshot.invalid).toEqual([]);
  expect(snapshot.entries).toHaveLength(3);
  expect(parseFeedbackMarkdown(serializeFeedbackRecord(saved1.record))).toEqual(
    saved1.record,
  );
});

test("enforces directory safety, permissions, symlink rejection, duplicate ID and filename disambiguation", () => {
  using box = makeSandbox();

  // Reject writing inside a fresh git repo
  const tempRepo = join(box.root, "repo");
  mkdirSync(tempRepo, { recursive: true });
  const init = Bun.spawnSync(["git", "init", "-q"], { cwd: tempRepo });
  expect(init.exitCode).toBe(0);
  expect(() =>
    saveFeedback({
      dir: join(tempRepo, "feedback"),
      project: "alpha",
      slug: "inside-repo",
    }),
  ).toThrow("feedback-dir-inside-git-repo");

  // Reject writing inside a deeply nested non-existent subdir of a git repo
  expect(() =>
    saveFeedback({
      dir: join(tempRepo, ".cache", "nested", "bad-feedback"),
      project: "alpha",
      slug: "inside-nested-repo",
    }),
  ).toThrow("feedback-dir-inside-git-repo");

  // Reject symlinked feedback directory
  const realTarget = join(box.root, "real-target");
  const linkDir = join(box.root, "link-dir");
  mkdirSync(realTarget, { recursive: true });
  symlinkSync(realTarget, linkDir);
  expect(() =>
    saveFeedback({
      dir: linkDir,
      project: "alpha",
      slug: "via-symlink",
    }),
  ).toThrow("feedback-dir-symlink-rejected");
  expect(() => readFeedbackStore(linkDir)).toThrow(
    "feedback-dir-symlink-rejected",
  );

  // Verify dir mode 0700 and file mode 0600
  const first = saveFeedback({
    dir: box.dir,
    project: "alpha",
    slug: "collision",
    id: "id-first-1111",
    now: new Date("2026-12-23T09:00:00.000Z"),
  });
  expect(statSync(box.dir).mode & 0o777).toBe(0o700);
  expect(statSync(first.path).mode & 0o777).toBe(0o600);
  expect(first.file).toBe("2026-12-23-alpha-collision.md");

  // Reject duplicate ID
  expect(() =>
    saveFeedback({
      dir: box.dir,
      project: "beta",
      slug: "other",
      id: "id-first-1111",
      now: new Date("2026-12-23T10:00:00.000Z"),
    }),
  ).toThrow("duplicate-feedback-id");

  // Disambiguate filename collision when same project + slug + date have distinct IDs
  const second = saveFeedback({
    dir: box.dir,
    project: "alpha",
    slug: "collision",
    id: "id-second-2222",
    now: new Date("2026-12-23T11:00:00.000Z"),
  });
  expect(second.file).not.toBe(first.file);
  expect(second.file).toBe("2026-12-23-alpha-collision-id-secon.md");

  // Distinct project with same date and slug needs no disambiguation suffix
  const third = saveFeedback({
    dir: box.dir,
    project: "beta",
    slug: "collision",
    id: "id-third-3333",
    now: new Date("2026-12-23T12:00:00.000Z"),
  });
  expect(third.file).toBe("2026-12-23-beta-collision.md");

  // Reject symlinked markdown entry without crashing readFeedbackStore
  const outside = join(box.root, "outside.md");
  writeFileSync(outside, serializeFeedbackRecord(first.record), "utf8");
  symlinkSync(outside, join(box.dir, "2026-12-23-linked.md"));
  const snap = readFeedbackStore(box.dir);
  expect(snap.entries).toHaveLength(3);
  expect(snap.invalid).toEqual([
    { file: "2026-12-23-linked.md", error: "symlink-rejected" },
  ]);
});

test("update lifecycle increments revision and preserves immutable fields", () => {
  using box = makeSandbox();
  const saved = saveFeedback({
    dir: box.dir,
    project: "alpha",
    slug: "slow-check",
    id: "abcd1234-1111-2222-3333-444455556666",
    title: "Slow check",
    localNotes: "first note",
    now: new Date("2026-12-20T08:00:00.000Z"),
  });

  saveFeedback({
    dir: box.dir,
    project: "beta",
    slug: "other",
    id: "abcd9999-1111-2222-3333-444455556666",
    now: new Date("2026-12-20T09:00:00.000Z"),
  });

  // Ambiguous prefix fails
  expect(() =>
    updateFeedback({
      dir: box.dir,
      id: "abcd",
      status: "watching",
    }),
  ).toThrow("ambiguous-feedback-id");

  // Missing ID fails
  expect(() =>
    updateFeedback({
      dir: box.dir,
      id: "zzzz",
      status: "watching",
    }),
  ).toThrow("feedback-not-found");

  // Unambiguous prefix succeeds
  const updated = updateFeedback({
    dir: box.dir,
    id: "abcd1234",
    status: "watching",
    issueUrl: "https://github.com/samuelj1519/devnorm-source/issues/1",
    proposal: "Cache discovery step",
    appendNote: "second note",
    now: new Date("2026-12-24T08:00:00.000Z"),
  });
  expect(updated.file).toBe(saved.file);
  expect(updated.record).toMatchObject({
    id: saved.record.id,
    project: "alpha",
    createdAt: "2026-12-20T08:00:00.000Z",
    updatedAt: "2026-12-24T08:00:00.000Z",
    revision: 2,
    status: "watching",
    issueUrl: "https://github.com/samuelj1519/devnorm-source/issues/1",
    proposal: "Cache discovery step",
    localNotes: "first note\nsecond note",
  });

  // Exact ID update
  const adopted = updateFeedback({
    dir: box.dir,
    id: saved.record.id,
    status: "adopted",
    now: new Date("2026-12-24T09:00:00.000Z"),
  });
  expect(adopted.record.revision).toBe(3);
  expect(adopted.record.status).toBe("adopted");
});

test("analyze applies cross-project rule, filters, and tolerates malformed files", () => {
  using box = makeSandbox();

  // Missing directory returns empty report
  const empty = analyzeFeedback(box.dir);
  expect(empty.totalEntries).toBe(0);
  expect(empty.clusters).toEqual([]);
  expect(empty.invalidCount).toBe(0);

  // Two practice entries from SAME project -> keep-watching (distinctProjects=1)
  saveFeedback({
    dir: box.dir,
    project: "proj-a",
    slug: "single-1",
    topic: "single-proj-topic",
    type: "practice",
    kitVersion: "0.1.0",
    now: new Date("2026-12-20T10:00:00.000Z"),
  });
  saveFeedback({
    dir: box.dir,
    project: "proj-a",
    slug: "single-2",
    topic: "single-proj-topic",
    type: "practice",
    kitVersion: "0.1.0",
    now: new Date("2026-12-21T10:00:00.000Z"),
  });

  // Two practice entries from TWO DISTINCT projects -> promote-general
  saveFeedback({
    dir: box.dir,
    project: "proj-a",
    slug: "cross-1",
    topic: "cross-proj-topic",
    type: "practice",
    kitVersion: "0.1.0",
    now: new Date("2026-12-21T12:00:00.000Z"),
  });
  saveFeedback({
    dir: box.dir,
    project: "proj-b",
    slug: "cross-2",
    topic: "cross-proj-topic",
    type: "practice",
    kitVersion: "0.1.1",
    now: new Date("2026-12-22T12:00:00.000Z"),
  });

  // Active defect -> fix-defect
  saveFeedback({
    dir: box.dir,
    project: "proj-c",
    slug: "bug-1",
    topic: "defect-topic",
    type: "defect",
    blocking: true,
    kitVersion: "0.1.1",
    now: new Date("2026-12-23T12:00:00.000Z"),
  });

  // All closed entries -> closed
  saveFeedback({
    dir: box.dir,
    project: "proj-a",
    slug: "done-1",
    topic: "closed-topic",
    type: "defect",
    status: "adopted",
    kitVersion: "0.1.0",
    now: new Date("2026-12-10T12:00:00.000Z"),
  });

  // Malformed file should be captured in invalid without failing analyze
  writeFileSync(
    join(box.dir, "2026-12-23-broken.md"),
    "not frontmatter",
    "utf8",
  );

  const report = analyzeFeedback(box.dir);
  expect(report.totalEntries).toBe(6);
  expect(report.invalidCount).toBe(1);
  expect(report.invalid[0]?.file).toBe("2026-12-23-broken.md");
  expect(report.blockingOpen).toBe(1);
  expect(report.byStatus).toEqual({
    new: 5,
    watching: 0,
    adopted: 1,
    dismissed: 0,
  });
  expect(report.byType).toEqual({ defect: 2, practice: 4 });
  expect(report.byKitVersion).toEqual({ "0.1.0": 4, "0.1.1": 2 });

  expect(
    report.clusters.map((c) => [c.topic, c.recommendation, c.distinctProjects]),
  ).toEqual([
    ["defect-topic", "fix-defect", 1],
    ["cross-proj-topic", "promote-general", 2],
    ["single-proj-topic", "keep-watching", 1],
    ["closed-topic", "closed", 0],
  ]);

  // Filters: since
  const recent = analyzeFeedback(box.dir, { since: "2026-12-22" });
  expect(recent.matchedEntries).toBe(2);

  // Filters: project + status + type
  const filtered = analyzeFeedback(box.dir, {
    project: "proj-a",
    statuses: ["new"],
    type: "practice",
  });
  expect(filtered.matchedEntries).toBe(3);
});

test("export strips all local-only fields from JSON and Markdown outputs", () => {
  using box = makeSandbox();
  const saved = saveFeedback({
    dir: box.dir,
    project: "SECRET_PROJECT_NAME",
    slug: "private-slug",
    topic: "SECRET_TOPIC",
    title: "SECRET_TITLE",
    issueUrl: "https://example.invalid/private/99",
    localNotes: "SECRET_LOCAL_NOTE",
    blocking: true,
    resolved: false,
    context: "Synthetic context",
    expected: "Expected behavior",
    observed: "Observed behavior",
    proposal: "Synthetic proposal",
    now: new Date("2026-12-24T01:02:03.000Z"),
  });

  const exported = exportPublicFeedback(box.dir, saved.record.id.slice(0, 8));
  const jsonText = JSON.stringify(exported.draft);

  for (const leak of [
    "SECRET_PROJECT_NAME",
    "SECRET_TOPIC",
    "SECRET_TITLE",
    "SECRET_LOCAL_NOTE",
    "example.invalid",
    "2026-12-24",
    box.dir,
    saved.file,
    '"status"',
    '"project"',
    '"topic"',
    '"localNotes"',
  ]) {
    expect(jsonText).not.toContain(leak);
    expect(exported.markdown).not.toContain(leak);
  }

  expect(exported.draft).toEqual({
    formatVersion: 1,
    id: saved.record.id,
    revision: 1,
    type: "practice",
    kitVersion: null,
    dnVersion: null,
    blocking: true,
    resolved: false,
    context: "Synthetic context",
    expected: "Expected behavior",
    observed: "Observed behavior",
    scope: "",
    proposal: "Synthetic proposal",
    evidence: "",
    cost: "",
    unknowns: "",
  });
  expect(exported.markdown).toContain("# DevNorm Feedback · local draft");
  expect(exported.markdown).toContain("- blocking · true");
  expect(exported.markdown).toContain("- dnVersion · unknown");
});

test("CLI works end-to-end and built Kit stays isolated from feedback inbox code", async () => {
  using box = makeSandbox();
  const run = (args: string[], stdin?: string) => {
    const r = spawnSync(process.execPath, ["--no-install", cliPath, ...args], {
      cwd: repoRoot,
      env: { ...process.env, DEVNORM_FEEDBACK_DIR: box.dir },
      input: stdin,
      encoding: "utf8",
    });
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  // Invalid flag exits 2
  const bad = run(["list", "--bogus"]);
  expect(bad.exitCode).toBe(2);
  expect(JSON.parse(bad.stdout)).toMatchObject({
    ok: false,
    error: "unknown-flag:--bogus",
  });

  // Save via piped stdin JSON
  const piped = JSON.stringify({
    formatVersion: 1,
    id: "cli-test-id-0001",
    revision: 1,
    type: "practice",
    kitVersion: "0.1.0",
    dnVersion: "0.1.0",
    context: "",
    expected: "",
    observed: "",
    scope: "",
    proposal: "",
    evidence: "",
    cost: "",
    unknowns: "",
  });
  const saveRes = run(
    [
      "save",
      "--project",
      "demo-a",
      "--slug",
      "cli-topic",
      "--title",
      "CLI topic",
      "--observed",
      "Something happened",
    ],
    piped,
  );
  expect(saveRes.exitCode, saveRes.stdout + saveRes.stderr).toBe(0);
  const saveJson = JSON.parse(saveRes.stdout);
  expect(saveJson.ok).toBe(true);
  expect(saveJson.record.id).toBe("cli-test-id-0001");

  // List & Analyze
  const listRes = run(["list", "--active", "--format", "md"]);
  expect(listRes.exitCode).toBe(0);
  expect(listRes.stdout).toContain("cli-topic");
  expect(listRes.stdout).toContain("demo-a");

  const analyzeRes = run(["analyze", "--active", "--format", "json"]);
  expect(analyzeRes.exitCode).toBe(0);
  const report = JSON.parse(analyzeRes.stdout);
  expect(report.clusters[0]).toMatchObject({
    topic: "cli-topic",
    recommendation: "keep-watching",
    distinctProjects: 1,
  });

  // Update
  const updRes = run([
    "update",
    "--id",
    "cli-test-id",
    "--status",
    "watching",
    "--append-note",
    "Check again",
  ]);
  expect(updRes.exitCode).toBe(0);
  expect(JSON.parse(updRes.stdout).record).toMatchObject({
    revision: 2,
    status: "watching",
    localNotes: "Check again",
  });

  // Export
  const expRes = run(["export", "--id", "cli-test-id", "--format", "md"]);
  expect(expRes.exitCode).toBe(0);
  expect(expRes.stdout).toContain("- revision · 2");
  expect(expRes.stdout).not.toContain("demo-a");
  expect(expRes.stdout).not.toContain("Check again");

  // Verify built Kit stays free of maintainer feedback store files
  const kitOut = join(box.root, "kit");
  const { files } = await buildKit(repoRoot, {
    purpose: "preview",
    dirty: true,
    outDir: kitOut,
  });
  expect(
    [...files.keys()].filter((k) =>
      /inbox|ISSUE_TEMPLATE|scripts\/feedback|feedback-store/.test(k),
    ),
  ).toEqual([]);
});
