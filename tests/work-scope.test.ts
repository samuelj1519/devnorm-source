import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKit } from "../src/kit/build.ts";

const root = join(import.meta.dir, "..");
const preview = {
  purpose: "preview",
  dirty: true,
  sourceCommit: "a".repeat(40),
  sourceTree: "b".repeat(40),
} as const;

test("standalone readers can reach delegation without entering the software workflow", async () => {
  const { files } = await buildKit(root, preview);
  for (const host of [".claude-plugin", ".cursor-plugin"]) {
    const manifest = files.get(host + "/plugin.json");
    const { description } = JSON.parse(
      new TextDecoder().decode(manifest!.bytes),
    );
    expect(description).toContain("agents and people");
    expect(description).toContain("software");
  }
  const read = (path: string) =>
    new TextDecoder().decode(files.get("skills/devnorm/" + path)?.bytes);
  const [common, software] = read("SKILL.md").split("## Software engineering");
  expect(common).not.toMatch(/\bdn (route|gate|verify)\b/);
  expect(software).toContain("dn route");
  expect(software).toContain("dn gate commit");
  expect(software).toContain("dn verify");

  const link = common!.match(/(cards\/[\w-]+\.md)#delegation\b/);
  expect(link).not.toBeNull();
  const section = read(link![1]!)
    .split("## Delegation\n")[1]
    ?.split("\n## ")[0];
  expect(section).toContain("Super-Agent");
  expect(section).toContain("Coordinator");
  expect(section).not.toMatch(/\bdn (route|gate|verify)\b/);
});

test("routing the actual write preserves the risk of a mixed request in the standalone CLI", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "dn work "));
  try {
    await buildKit(root, { ...preview, outDir });
    const cwd = join(outDir, "skills/devnorm");
    const route = (summary: string, fact: string) => {
      const run = Bun.spawnSync(
        [
          process.execPath,
          join(cwd, "bin/dn"),
          "route",
          "--task",
          summary,
          fact,
        ],
        { cwd, env: { PATH: "", HOME: outDir } },
      );
      expect(run.exitCode).toBe(0);
      return JSON.parse(run.stdout.toString());
    };

    const read = "只读调研反馈";
    const write = "修改支付权限配置";
    for (const summary of [read + "，再" + write, write]) {
      const result = route(summary, "--guarantee");
      expect(result).toMatchObject({ class: "formal", prior_review: true });
      expect(result.cards).toEqual(
        expect.arrayContaining([
          "design",
          "verify-design",
          "review",
          "deliver",
        ]),
      );
    }
    expect(route(write, "--guarantee").cards).toContain("implement");
    expect(route(read, "--direct").cards).not.toContain("implement");
    expect(route("只读了解需求，然后修改仓库文案", "--direct").class).toBe(
      "direct",
    );
    expect(route("修改仓库文案", "--direct")).toMatchObject({
      class: "direct",
      prior_review: false,
      currentCards: ["implement"],
    });
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("the shared router links to conditional design review in the shipped kit", async () => {
  const { files } = await buildKit(root, preview);
  const read = (name: string) =>
    new TextDecoder().decode(files.get("skills/devnorm/" + name)?.bytes);
  const common = read("SKILL.md").split("## Software engineering")[0]!;
  const link = common.match(/(cards\/[\w-]+\.md)#design-choices\b/);
  expect(link).not.toBeNull();
  const section = read(link![1]!)
    .split("## Design choices\n")[1]
    ?.split("\n## ")[0];
  expect(common).toMatch(/open presentation choices.*preference feedback/i);
  expect(common).toMatch(/skip prescribed edits and routine replies/i);
  expect(section).toMatch(
    /consequential decisions.*alternatives actually considered/i,
  );
  expect(section).toMatch(/never invent alternatives/i);
  expect(section).toMatch(/one-off feedback local/i);
  expect(section).toMatch(/propose reusable preferences for confirmation/i);
  expect(section).toMatch(
    /confirm the rule, scope and .*destination before saving/i,
  );
  expect(common).not.toContain("每项决策时还考虑过的其他方案");
});
