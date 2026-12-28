import { expect, test } from "bun:test";
import { join } from "node:path";
import { buildKit } from "../src/kit/build.ts";

test("planning and review reach runnable increments in the shipped skill", async () => {
  const { files } = await buildKit(join(import.meta.dir, ".."), {
    purpose: "preview",
    dirty: true,
    sourceCommit: "a".repeat(40),
    sourceTree: "b".repeat(40),
  });
  const read = (path: string) =>
    new TextDecoder().decode(files.get("skills/devnorm/" + path)?.bytes);
  const software = read("SKILL.md").split("## Software engineering")[1]!;
  expect(software).toContain("prior review");
  expect(software).toContain("independent final review");
  expect(software).toContain("dn gate commit");
  const link = software.match(/(cards\/[\w-]+\.md)#runnable-increments/);
  expect(link).not.toBeNull();
  const section = read(link![1]!)
    .split("## Runnable increments\n")[1]
    ?.split("\n## ")[0];
  expect(software).toContain("Skip this for isolated fixes");
  expect(section).toContain("intended architecture");
  expect(section).toContain("allowed substitutes");
  expect(section).toContain("rerun earlier paths");
  expect(section).toContain("public API");
  expect(section).toContain("isolated copy");
  expect(read("cards/verify-design.md")).toContain("first increment");
  expect(read("cards/review.md")).toContain("original acceptance");
});

test("resuming work keeps acceptance separate and respects closed decisions", async () => {
  const { files } = await buildKit(join(import.meta.dir, ".."), {
    purpose: "preview",
    dirty: true,
    sourceCommit: "a".repeat(40),
    sourceTree: "b".repeat(40),
  });
  const read = (path: string) =>
    new TextDecoder().decode(files.get("skills/devnorm/" + path)?.bytes);
  const common = read("SKILL.md").split("## Software engineering")[0]!;
  expect(common).toMatch(/acceptance and release separately/i);
  expect(common).toMatch(/completed or canceled.*explicitly reopened/i);
  expect(common).toMatch(/unclear.*verify/i);
  expect(common).toMatch(/only.*supported by the request/i);
  expect(common).toMatch(
    /acceptance and release separately when both are due/i,
  );
  expect(read("cards/design.md")).toContain(
    "concrete input and expected output",
  );
  expect(read("cards/debug.md")).toContain("resume the blocked check");
  expect(read("cards/incident.md")).toContain(
    "original ID and next read-only check",
  );
  expect(read("cards/implement.md")).toContain("earlier working paths");
  expect(read("cards/deliver.md")).toContain("outstanding acceptance");
});
