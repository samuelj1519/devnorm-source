import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { detectAiAntiPatterns } from "../src/guard/ai-antipatterns.ts";
import {
  evaluateScopeGuard,
  scanSecretsAndPrivatePaths,
} from "../src/guard/secrets-scope.ts";
import { runGitTestGuard } from "../src/guard/test-guard.ts";
import { gitOrThrow } from "../src/shared/git.ts";

// Synthetic secret fixtures constructed at runtime so this test file itself
// never contains literal secret strings.
const FAKE_AWS_KEY = "AKIA" + "IOSFODNN7EXAMPLE";
const FAKE_GH_CLASSIC = "ghp_" + "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8";
const FAKE_GH_PAT =
  "github_pat_" +
  "11AAAAAA00000000000000" +
  "_" +
  "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const FAKE_OPENAI_KEY = "sk-proj-" + "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd";
const FAKE_ANTHROPIC_KEY =
  "sk-ant-api03-" + "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const FAKE_GOOGLE_KEY = "AIza" + "SyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe";
const FAKE_PEM_HEADER = "-----BEGIN " + "RSA PRIVATE KEY-----";
const FAKE_MAC_PATH = "/Users/" + "jdoe99" + "/code/secret";
const FAKE_LINUX_PATH = "/home/" + "jdoe99" + "/workspace";
const FAKE_WIN_PATH = "C:\\" + "Users\\" + "jdoe99" + "\\Documents\\cfg";
const FAKE_SSH_PATH = "~/" + ".ssh/id_rsa";

describe("AI anti-pattern detector", () => {
  test("catches newly added assertionless test cases and empty dedicated test files", () => {
    const emptyFile = detectAiAntiPatterns([
      {
        file: "tests/empty.test.ts",
        status: "A",
        before: null,
        after: `export const helper = 1;\n`,
      },
    ]);
    expect(emptyFile).toHaveLength(1);
    expect(emptyFile[0]?.rule).toBe("assertionless-test");
    expect(emptyFile[0]?.severity).toBe("warning");
    expect(emptyFile[0]?.line).toBe(1);

    const addedCase = detectAiAntiPatterns(
      [
        {
          file: "tests/math.test.ts",
          status: "M",
          before: `import { test, expect } from "bun:test";\ntest("old real", () => {\n  expect(add(1, 2)).toBe(3);\n});\n`,
          after: `import { test, expect } from "bun:test";\ntest("old real", () => {\n  expect(add(1, 2)).toBe(3);\n});\ntest("no assert", () => {\n  add(2, 3);\n});\n`,
        },
      ],
      { severity: "error" },
    );
    expect(addedCase).toHaveLength(1);
    expect(addedCase[0]?.rule).toBe("assertionless-test");
    expect(addedCase[0]?.severity).toBe("error");
    expect(addedCase[0]?.line).toBe(5);
  });

  test("does NOT flag skipped/todo tests, helper fixtures, src/guard/test-guard.ts, or tests with trailing timeout/options", () => {
    const findings = detectAiAntiPatterns([
      {
        file: "tests/my-fixture.ts",
        status: "A",
        before: null,
        after: `export function makeFixture() { return { ok: true }; }\n`,
      },
      {
        file: "src/guard/test-guard.ts",
        status: "A",
        before: null,
        after: `export function runGuard() { return { ok: true }; }\n`,
      },
      {
        file: "tests/valid.test.ts",
        status: "A",
        before: null,
        after: [
          `import { test, expect } from "bun:test";`,
          `function checkResult(v: number) { expect(v).toBe(42); }`,
          `function namedCase() { expect(compute(21)).toBe(42); }`,
          `test.todo("future case");`,
          `test.skip("temporarily skipped", () => {});`,
          `test("skipped via trailing options", () => {}, { skip: true });`,
          `test("real direct assertion", () => {`,
          `  expect(compute(21)).toBe(42);`,
          `});`,
          `test("real helper assertion", () => {`,
          `  checkResult(compute(21));`,
          `});`,
          `test("real assertion with numeric timeout", async () => {`,
          `  expect(await computeAsync(21)).toBe(42);`,
          `}, 15000);`,
          `test("real assertion with options object", () => {`,
          `  expect(compute(21)).toBe(42);`,
          `}, { timeout: 15000 });`,
          `test("named identifier callback with timeout", namedCase, 15000);`,
        ].join("\n"),
      },
    ]);
    expect(findings).toEqual([]);

    // Positive check: assertionless test WITH trailing timeout is still caught
    const badTimeout = detectAiAntiPatterns([
      {
        file: "tests/bad-timeout.test.ts",
        status: "A",
        before: null,
        after: [
          `import { test } from "bun:test";`,
          `function emptyNamed() { doWork(); }`,
          `test("no assert with timeout", async () => {`,
          `  await doWork();`,
          `}, 15000);`,
          `test("empty named callback with timeout", emptyNamed, 15000);`,
        ].join("\n"),
      },
    ]);
    expect(badTimeout.map((f) => [f.rule, f.line])).toEqual([
      ["assertionless-test", 3],
      ["assertionless-test", 6],
    ]);
  });

  test("catches tautological literal/self-identity assertions and mock-only tests", () => {
    const findings = detectAiAntiPatterns([
      {
        file: "tests/bad.test.ts",
        status: "A",
        before: null,
        after: [
          `import { test, expect, mock } from "bun:test";`,
          `test("tautology literals", () => {`,
          `  expect(true).toBe(true);`,
          `  expect(1).toBe(1);`,
          `});`,
          `test("tautology self", () => {`,
          `  const x = compute();`,
          `  expect(x).toBe(x);`,
          `});`,
          `test("mock only", () => {`,
          `  const fn = mock(() => 1);`,
          `  run(fn);`,
          `  expect(fn).toHaveBeenCalledTimes(1);`,
          `  expect(fn).toHaveBeenCalledWith("ok");`,
          `});`,
        ].join("\n"),
      },
    ]);
    expect(
      findings.every((f) => f.rule === "tautological-or-mock-only-test"),
    ).toBe(true);
    expect(findings.map((f) => f.line)).toEqual([3, 4, 8, 10]);
  });

  test("does NOT flag mock assertion combined with real production output assertion or call-determinism check", () => {
    const findings = detectAiAntiPatterns([
      {
        file: "tests/good-mock.test.ts",
        status: "A",
        before: null,
        after: [
          `import { test, expect, mock } from "bun:test";`,
          `test("verifies side effect and return value", () => {`,
          `  const notify = mock(() => {});`,
          `  const result = processOrder(notify, 10);`,
          `  expect(notify).toHaveBeenCalledWith("paid");`,
          `  expect(result.total).toBe(10);`,
          `});`,
          `test("determinism check on function call", () => {`,
          `  expect(hash("abc")).toBe(hash("abc"));`,
          `});`,
        ].join("\n"),
      },
    ]);
    expect(findings).toEqual([]);
  });

  test("catches newly added silent empty catch blocks and ignores untouched pre-existing or handling catches", () => {
    const before = [
      `export function existing() {`,
      `  try { legacy(); } catch {}`,
      `}`,
    ].join("\n");
    const after = [
      `// added header comment shifts line numbers`,
      `export function existing() {`,
      `  try { legacy(); } catch {}`,
      `}`,
      `export function handled() {`,
      `  try { work(); } catch (err) { console.error(err); }`,
      `}`,
      `export function rethrown() {`,
      `  try { work(); } catch (err) { throw err; }`,
      `}`,
      `export function badNew() {`,
      `  try { dangerous(); } catch (e) {}`,
      `}`,
      `export function badCommentOnly() {`,
      `  try { risky(); } catch { /* swallowed */ }`,
      `}`,
    ].join("\n");

    const findings = detectAiAntiPatterns([
      { file: "src/service.ts", status: "M", before, after },
    ]);
    expect(findings).toHaveLength(2);
    expect(findings.every((f) => f.rule === "silent-catch")).toBe(true);
    expect(findings.map((f) => f.line)).toEqual([12, 15]);
  });

  test("honors reasoned inline devnorm-ignore comments and rejects empty reasons or wrong rules", () => {
    const findings = detectAiAntiPatterns([
      {
        file: "src/ignore.ts",
        status: "A",
        before: null,
        after: [
          `export function suppressedPrev() {`,
          `  // devnorm-ignore: silent-catch best-effort cleanup of temp file`,
          `  try { rm(); } catch {}`,
          `}`,
          `export function suppressedSame() {`,
          `  try { rm(); } catch {} // devnorm-ignore: silent-catch ENOENT expected`,
          `}`,
          `export function noReason() {`,
          `  // devnorm-ignore: silent-catch`,
          `  try { rm(); } catch {}`,
          `}`,
          `export function wrongRule() {`,
          `  // devnorm-ignore: secret-scan unrelated suppression`,
          `  try { rm(); } catch {}`,
          `}`,
        ].join("\n"),
      },
    ]);
    expect(findings.map((f) => f.line)).toEqual([10, 14]);
  });
});

describe("secret, private-path, and scope guard", () => {
  test("detects common secrets and private local paths with redacted matchPreview", () => {
    const content = [
      `const a = "${FAKE_AWS_KEY}";`,
      `const g1 = "${FAKE_GH_CLASSIC}";`,
      `const g2 = "${FAKE_GH_PAT}";`,
      `const o = "${FAKE_OPENAI_KEY}";`,
      `const an = "${FAKE_ANTHROPIC_KEY}";`,
      `const gg = "${FAKE_GOOGLE_KEY}";`,
      `const p = "${FAKE_PEM_HEADER}";`,
      `const m = "${FAKE_MAC_PATH}";`,
      `const l = "${FAKE_LINUX_PATH}";`,
      `const w = "${FAKE_WIN_PATH}";`,
      `const s = "${FAKE_SSH_PATH}";`,
    ].join("\n");

    const findings = scanSecretsAndPrivatePaths([
      { file: "src/config.ts", status: "A", before: null, after: content },
    ]);

    expect(findings.map((f) => f.rule)).toEqual([
      "aws-access-key",
      "github-token",
      "github-token",
      "ai-api-key",
      "ai-api-key",
      "ai-api-key",
      "private-key-header",
      "private-local-path",
      "private-local-path",
      "private-local-path",
      "private-local-path",
    ]);
    expect(findings.map((f) => f.line)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    // Ensure raw secrets and real usernames are never leaked in previews
    const serialized = JSON.stringify(findings);
    expect(serialized).not.toContain(FAKE_AWS_KEY);
    expect(serialized).not.toContain(FAKE_GH_CLASSIC);
    expect(serialized).not.toContain(FAKE_OPENAI_KEY);
    expect(serialized).not.toContain(FAKE_ANTHROPIC_KEY);
    expect(serialized).not.toContain(FAKE_GOOGLE_KEY);
    expect(serialized).not.toContain("jdoe99");
  });

  test("ignores untouched pre-existing lines, placeholders, allowPaths, allowPatterns, and reasoned devnorm-ignore", () => {
    const preExisting = `const old = "${FAKE_AWS_KEY}";\n`;
    const updated = [
      `const old = "${FAKE_AWS_KEY}";`,
      `const doc1 = "/Users/<user>/project";`,
      `const doc2 = "/Users/example/project";`,
      `const doc3 = "/home/runner/work/repo";`,
      `const route = "/home/dashboard";`,
      `const ignored = "${FAKE_GH_CLASSIC}"; // devnorm-ignore: secret-scan synthetic fixture`,
      `// devnorm-ignore: secret-scan documented example`,
      `const ignoredPrev = "${FAKE_MAC_PATH}";`,
      `const noReason = "${FAKE_AWS_KEY}"; // devnorm-ignore: secret-scan`,
    ].join("\n");

    const findings = scanSecretsAndPrivatePaths(
      [
        {
          file: "src/app.ts",
          status: "M",
          before: preExisting,
          after: updated,
        },
        {
          file: "docs/allowed.md",
          status: "A",
          before: null,
          after: `key=${FAKE_AWS_KEY}\n`,
        },
        {
          file: "src/pattern-allowed.ts",
          status: "A",
          before: null,
          after: `const sample = "${FAKE_AWS_KEY}"; // ALLOWED_FIXTURE\n`,
        },
      ],
      {
        allowPaths: ["docs/**"],
        allowPatterns: ["ALLOWED_FIXTURE"],
      },
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.file).toBe("src/app.ts");
    expect(findings[0]?.rule).toBe("aws-access-key");
    expect(findings[0]?.line).toBe(9);
  });

  test("skips binary blobs and respects enabled: false", () => {
    const bin = `prefix\0${FAKE_AWS_KEY}\n`;
    expect(
      scanSecretsAndPrivatePaths([
        { file: "assets/blob.bin", status: "A", before: null, after: bin },
      ]),
    ).toEqual([]);
    expect(
      scanSecretsAndPrivatePaths(
        [{ file: "src/a.ts", status: "A", before: null, after: FAKE_AWS_KEY }],
        { enabled: false },
      ),
    ).toEqual([]);
  });

  test("evaluateScopeGuard reports out-of-scope paths and maxFiles breaches cleanly", () => {
    const ok = evaluateScopeGuard(["src/a.ts", "tests/a.test.ts"], {
      allowPaths: ["src/**", "tests/**"],
      maxFiles: 2,
    });
    expect(ok).toEqual([]);

    const bad = evaluateScopeGuard(
      ["src/a.ts", "src/a.ts", "docs/notes.md", "infra/deploy.sh"],
      {
        allowPaths: ["src/**"],
        maxFiles: 2,
      },
    );
    expect(bad.map((v) => v.rule)).toEqual([
      "out-of-scope-path",
      "out-of-scope-path",
      "max-files-exceeded",
    ]);
    expect(bad[0]?.file).toBe("docs/notes.md");
    expect(bad[1]?.file).toBe("infra/deploy.sh");
  });
});

describe("runGitTestGuard v2 integration", () => {
  test("reports warnings without failing by default, fails on error mode, secrets, and scope violations", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "devnorm-guard-v2-"));
    try {
      gitOrThrow(["init", "-b", "main"], { cwd: tmp });
      gitOrThrow(["config", "user.email", "a@test.local"], { cwd: tmp });
      gitOrThrow(["config", "user.name", "Author"], { cwd: tmp });
      mkdirSync(path.join(tmp, "src"), { recursive: true });
      writeFileSync(
        path.join(tmp, "src/app.ts"),
        `export function run() { try { ok(); } catch (e) { console.error(e); } }\n`,
      );
      gitOrThrow(["add", "."], { cwd: tmp });
      gitOrThrow(["commit", "-m", "init"], { cwd: tmp });

      // Add silent catch -> warning (pass by default), fail in error mode
      writeFileSync(
        path.join(tmp, "src/app.ts"),
        `export function run() { try { ok(); } catch {} }\n`,
      );
      gitOrThrow(["add", "src/app.ts"], { cwd: tmp });

      const warnRes = runGitTestGuard({ cwd: tmp, mode: "staged" });
      expect(warnRes.ok).toBe(true);
      expect(warnRes.verdict).toBe("pass");
      expect(warnRes.antiPatterns).toHaveLength(1);
      expect(warnRes.antiPatterns[0]?.rule).toBe("silent-catch");
      expect(warnRes.antiPatterns[0]?.severity).toBe("warning");
      expect(warnRes.secretFindings).toEqual([]);
      expect(warnRes.scopeViolations).toEqual([]);

      const errRes = runGitTestGuard({
        cwd: tmp,
        mode: "staged",
        antiPatterns: { mode: "error" },
      });
      expect(errRes.ok).toBe(false);
      expect(errRes.verdict).toBe("fail");
      expect(errRes.antiPatterns[0]?.severity).toBe("error");

      // Rename with pre-existing secret does NOT double-scan or falsely flag untouched lines
      writeFileSync(
        path.join(tmp, "src/renamed.ts"),
        `export const k = "${FAKE_AWS_KEY}";\n`,
      );
      gitOrThrow(["add", "src/renamed.ts"], { cwd: tmp });
      gitOrThrow(["commit", "-m", "commit secret baseline"], { cwd: tmp });
      gitOrThrow(["mv", "src/renamed.ts", "src/moved.ts"], { cwd: tmp });

      const movedRes = runGitTestGuard({
        cwd: tmp,
        mode: "staged",
        scopeGuard: { allowPaths: ["src/**"], maxFiles: 1 },
      });
      expect(movedRes.secretFindings).toEqual([]);
      expect(movedRes.scopeViolations).toEqual([]);
      expect(movedRes.ok).toBe(true);

      // Out-of-scope file fails verdict
      const scopeFail = runGitTestGuard({
        cwd: tmp,
        mode: "staged",
        scopeGuard: { allowPaths: ["docs/**"] },
      });
      expect(scopeFail.ok).toBe(false);
      expect(scopeFail.verdict).toBe("fail");
      expect(scopeFail.scopeViolations[0]?.rule).toBe("out-of-scope-path");
      expect(scopeFail.scopeViolations[0]?.file).toBe("src/moved.ts");

      // Commit the rename cleanly, then add a new secret line -> only the added line is flagged
      gitOrThrow(["commit", "-m", "rename file"], { cwd: tmp });
      writeFileSync(
        path.join(tmp, "src/moved.ts"),
        `export const k = "${FAKE_AWS_KEY}";\nexport const g = "${FAKE_GH_CLASSIC}";\n`,
      );
      gitOrThrow(["add", "src/moved.ts"], { cwd: tmp });
      const secFail = runGitTestGuard({ cwd: tmp, mode: "staged" });
      expect(secFail.ok).toBe(false);
      expect(secFail.verdict).toBe("fail");
      expect(secFail.secretFindings).toHaveLength(1);
      expect(secFail.secretFindings[0]?.rule).toBe("github-token");
      expect(secFail.secretFindings[0]?.line).toBe(2);

      // Rename with small edit (Git still detects R): pre-existing secret stays ignored
      writeFileSync(
        path.join(tmp, "src/multi.ts"),
        [
          `export const a = 1;`,
          `export const b = 2;`,
          `export const c = 3;`,
          `export const k = "${FAKE_AWS_KEY}";`,
          ``,
        ].join("\n"),
      );
      gitOrThrow(["reset"], { cwd: tmp });
      gitOrThrow(["checkout", "--", "src/moved.ts"], { cwd: tmp });
      gitOrThrow(["add", "src/multi.ts"], { cwd: tmp });
      gitOrThrow(["commit", "-m", "add multi baseline"], { cwd: tmp });
      gitOrThrow(["mv", "src/multi.ts", "src/multi-renamed.ts"], { cwd: tmp });
      writeFileSync(
        path.join(tmp, "src/multi-renamed.ts"),
        [
          `export const a = 1;`,
          `export const b = 2;`,
          `export const c = 3;`,
          `export const k = "${FAKE_AWS_KEY}";`,
          `export const g = "${FAKE_GH_CLASSIC}";`,
          ``,
        ].join("\n"),
      );
      gitOrThrow(["add", "src/multi-renamed.ts"], { cwd: tmp });
      const renameEditRes = runGitTestGuard({ cwd: tmp, mode: "staged" });
      expect(renameEditRes.ok).toBe(false);
      expect(renameEditRes.secretFindings).toHaveLength(1);
      expect(renameEditRes.secretFindings[0]?.rule).toBe("github-token");
      expect(renameEditRes.secretFindings[0]?.file).toBe(
        "src/multi-renamed.ts",
      );
      expect(renameEditRes.secretFindings[0]?.line).toBe(5);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
