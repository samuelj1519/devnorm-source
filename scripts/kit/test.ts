import { readdirSync } from "node:fs";
import { runTestGroups, testJobs } from "../../src/kit/verification-runner.ts";

const args = process.argv.slice(2);
const entries = readdirSync("tests", { withFileTypes: true });
// Keep native discovery for new layouts, selectors and custom reporters.
const nativeDiscovery = entries.some(
  (e) =>
    !e.isFile() ||
    (!e.name.endsWith(".test.ts") &&
      /(?:^|[._-])(?:test|spec)\./i.test(e.name)),
);
if (args.length || nativeDiscovery) {
  if (!args.length)
    console.error("[devnorm] nonstandard test layout, using native discovery");
  const proc = Bun.spawn(
    [process.execPath, "--no-install", "test", "./tests/", ...args],
    {
      stdio: ["inherit", "inherit", "inherit"],
    },
  );
  process.exit(await proc.exited);
}
const files = entries
  .filter((e) => e.name.endsWith(".test.ts"))
  .map((e) => "./tests/" + e.name)
  .sort();
const run = await runTestGroups(
  "tests",
  process.cwd(),
  files,
  testJobs(),
  console.error,
);
if (run.detail) console.error(run.detail);
console.error(
  `[devnorm] tests files=${files.length} elapsed=${run.elapsedMs}ms`,
);
process.exit(run.exit);
