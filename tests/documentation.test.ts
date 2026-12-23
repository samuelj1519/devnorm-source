import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKit } from "../src/kit/build.ts";
import {
  checkMarkdownFiles,
  collectMarkdownFiles,
} from "../src/spec/check-standard.ts";

const root = join(import.meta.dir, "..");

test("evaluation, review and community pages link to existing files and sections", () => {
  for (const folder of ["evals", "verification", ".github"]) {
    const files = collectMarkdownFiles(join(root, folder));
    expect(checkMarkdownFiles(root, files)).toEqual([]);
  }
});

test("readers can follow the published guides in both previews and releases", async () => {
  for (const purpose of ["preview", "release"] as const) {
    const outDir = mkdtempSync(join(tmpdir(), "dn guides "));
    try {
      await buildKit(root, {
        purpose,
        dirty: purpose === "preview",
        sourceCommit: "a".repeat(40),
        sourceTree: "b".repeat(40),
        outDir,
      });
      const files = collectMarkdownFiles(outDir);
      expect(checkMarkdownFiles(outDir, files)).toEqual([]);
      const read = (file: string) => readFileSync(join(outDir, file), "utf8");
      const readme = read("README.md");
      for (const name of ["setup", "workflow", "health", "troubleshooting"]) {
        const guide = "docs/" + name + ".md";
        expect(readme).toContain("](" + guide + ")");
        expect(read(guide)).toEqual(
          readFileSync(join(root, "kit", guide), "utf8"),
        );
      }
      for (const file of ["README.md", "CONTRIBUTING.md"]) {
        expect(read(file)).toContain("](SUPPORT.md)");
        expect(read(file)).toContain("](CODE_OF_CONDUCT.md)");
        expect(read(file)).not.toContain("{{");
      }
      expect(read("SUPPORT.md")).toContain(
        "https://github.com/samuelj1519/devnorm-source/issues/new/choose",
      );
      expect(read(".github/PULL_REQUEST_TEMPLATE.md")).toContain(
        "https://github.com/samuelj1519/devnorm-source/compare",
      );
      const missing = "docs/setup.md#missing-step";
      writeFileSync(
        join(outDir, "README.md"),
        readme + "\n[Setup](" + missing + ")\n",
      );
      expect(checkMarkdownFiles(outDir, files)).toEqual([
        expect.stringContaining("-> " + missing),
      ]);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }
});

test("the release help example previews the plan without updating either remote", () => {
  const help = spawnSync(
    process.execPath,
    ["--no-install", "scripts/kit/cli.ts", "release", "--help"],
    { cwd: root, encoding: "utf8" },
  );
  expect(help.status).toBe(0);
  const example = (help.stdout + help.stderr)
    .split("\n")
    .find((line) => line.includes("bun run release "));
  expect(example).toContain('--guard-base "$BASE_SHA"');
  expect(example).toContain("--dry-run");
});
