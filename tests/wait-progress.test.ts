import { expect, test } from "bun:test";
import { join } from "node:path";

test("synchronous waits report to stderr only while blocked and preserve the result or exception", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--no-install",
      "-e",
      `import { withWaitProgress } from "./src/shared/wait-progress.ts";
       import { spawnSync } from "node:child_process";
       import { writeSync } from "node:fs";
       const answer = withWaitProgress("pre-push checks", () =>
         spawnSync(process.execPath, ["-e", 'console.error("private output"); Bun.sleepSync(400); process.exit(7)']), 50);
       writeSync(2, "finished\\n");
       const original = new Error("private error");
       try {
         withWaitProgress("kit push", () => { throw original }, 50);
       } catch (error) {
         console.log(JSON.stringify([answer.status, error === original]));
       }
       Bun.sleepSync(150);`,
    ],
    { cwd: join(import.meta.dir, "..") },
  );
  const stderr = result.stderr.toString();
  expect(result.exitCode, stderr).toBe(0);
  expect(JSON.parse(result.stdout.toString())).toEqual([7, true]);
  expect(stderr).toMatch(
    /^(?:\[devnorm\] pre-push checks still running \(\d+s\)\n)+finished\n$/,
  );
});
