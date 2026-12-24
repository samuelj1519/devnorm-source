import { test, expect, afterEach } from "bun:test";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheckedStepAsync } from "../src/shared/diagnostic.ts";
import { runTestGroups, testGroups } from "../src/kit/verification-runner.ts";

const roots: string[] = [];
const files = ["task-resume", "release-intent", "new", "ordinary"].map(
  (name) => "./tests/" + name + ".test.ts",
);
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

test("full and affected selections partition exactly across all worker limits", () => {
  for (let mask = 0; mask < 16; mask++) {
    const selected = files.filter((_, i) => mask & (1 << i));
    for (const jobs of [1, 2, 3]) {
      const groups = testGroups([...selected, ...selected], jobs);
      expect(groups.length).toBeLessThanOrEqual(jobs);
      expect(groups.every((g) => g.files.length)).toBe(true);
      expect(groups.flatMap((g) => g.files).sort()).toEqual(
        [...selected].sort(),
      );
    }
  }
  expect(
    testGroups(files, 3)
      .map((g) => g.files.length)
      .sort(),
  ).toEqual([1, 1, 2]);
});

test("long unsplit suites start apart even when file order would collide", () => {
  const long = ["task-delivery", "workflow-properties", "reliability-r4"].map(
    (id) => "./tests/" + id + ".test.ts",
  );
  const inputs = long.flatMap((file, i) => [file, "a" + i, "b" + i]);
  const groups = testGroups(inputs, 3);
  expect(groups.map((g) => g.files[0]).sort()).toEqual([...long].sort());
  expect(groups.flatMap((g) => g.files).sort()).toEqual([...inputs].sort());
  expect(testGroups(inputs, 1)[0]!.files).toEqual(inputs);
});

test("the runner waits for every independent process and preserves every failure", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dn-runner-"));
  roots.push(dir);
  mkdirSync(join(dir, "tests"));
  for (const [i, file] of files.entries()) {
    writeFileSync(
      join(dir, file),
      `
      import {test,expect} from "bun:test";
      import {appendFileSync} from "node:fs";
      test("case-${i}",async()=>{
        if(${i}===3) await Bun.sleep(150);
        appendFileSync("done", "${i} "+process.pid+"\\n");
        console.log("out".repeat(50000));console.error("err".repeat(50000));
        expect(${i}).toBeGreaterThan(1);
      });`,
    );
  }
  const progress: string[] = [];
  const result = await runTestGroups("tests:tree", dir, files, 3, (line) =>
    progress.push(line),
  );
  expect(result.ok).toBe(false);
  expect(result.exit).toBe(1);
  expect(result.detail).toContain("(fail) case-0");
  expect(result.detail).toContain("(fail) case-1");
  expect(result.groups.filter((g) => g.exit !== 0)).toHaveLength(2);
  expect(result.groups.every((g) => g.elapsedMs > 0)).toBe(true);
  const rows = readFileSync(join(dir, "done"), "utf8").trim().split("\n");
  expect(rows.map((r) => r.split(" ")[0]).sort()).toEqual(["0", "1", "2", "3"]);
  expect(new Set(rows.map((r) => r.split(" ")[1])).size).toBe(3);
  expect(progress.join("\n")).toContain("other-1");
  expect(progress.join("\n")).not.toContain("errerrerr");
  expect((await runTestGroups("tests", dir, [], 1)).ok).toBe(false);
  expect((await runTestGroups("tests", dir, files.slice(2), 1)).ok).toBe(true);
});

test("abnormal exits and output limits cannot be accepted as successful tests", async () => {
  const run = (cmd: string[], limit?: number) =>
    runCheckedStepAsync("tests", cmd, process.cwd(), limit);
  const missing = await run(["/does-not-exist/dn-missing"]);
  expect(missing.exit).not.toBe(0);
  expect(missing.detail).toContain("ENOENT");
  const signal = await run([
    process.execPath,
    "-e",
    "process.kill(process.pid,'SIGTERM')",
  ]);
  expect(signal.exit).not.toBe(0);
  expect(signal.detail).toContain("SIGTERM");
  const overflow = await run(
    [process.execPath, "-e", "console.log('a'.repeat(5000))"],
    100,
  );
  expect(overflow.exit).not.toBe(0);
  expect(overflow.detail).toContain("maxBuffer");
  const failed = await run([
    process.execPath,
    "-e",
    "console.error('failed');process.exit(17)",
  ]);
  expect(failed.exit).toBe(17);
  expect(failed.detail).toContain("failed");
});

test("the test entrypoint preserves native selectors and nonstandard layouts", () => {
  const cwd = mkdtempSync(join(tmpdir(), "dn-discovery-"));
  roots.push(cwd);
  mkdirSync(join(cwd, "tests"));
  const script = join(import.meta.dir, "../scripts/kit/test.ts");
  const run = (...args: string[]) =>
    Bun.spawnSync([process.execPath, "--no-install", script, ...args], { cwd });
  writeFileSync(
    join(cwd, "tests/ordinary.test.ts"),
    'import {test} from "bun:test"; test("ordinary",()=>{});',
  );
  writeFileSync(join(cwd, "tests/helper.ts"), "");
  const simple = run();
  expect(simple.exitCode).toBe(0);
  expect(simple.stderr.toString()).toContain("files=1");
  writeFileSync(
    join(cwd, "tests/alternate.spec.js"),
    'import {test} from "bun:test"; test("alternate",()=>{throw Error("alternate failed")});',
  );
  const mixed = run();
  expect(mixed.exitCode).toBe(1);
  expect(mixed.stderr.toString()).toContain("alternate failed");
  expect(run("-t", "^ordinary$").exitCode).toBe(0);
  mkdirSync(join(cwd, "tests/nested"));
  writeFileSync(
    join(cwd, "tests/nested/inner.test.ts"),
    'import {test} from "bun:test"; test("inner",()=>{throw Error("nested failed")});',
  );
  writeFileSync(join(cwd, "tests/alternate.spec.js"), "");
  const nested = run();
  expect(nested.exitCode).toBe(1);
  expect(nested.stderr.toString()).toContain("nested failed");
});

test("native file-level runs execute dynamic, multiline, unicode and unnamed tests without -t filtering", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dn-native-titles-"));
  roots.push(dir);
  mkdirSync(join(dir, "tests"));
  const sampleFiles = ["./tests/dynamic.test.ts", "./tests/unnamed.test.ts"];
  writeFileSync(
    join(dir, sampleFiles[0]!),
    `
    import { test, expect } from "bun:test";
    import { appendFileSync } from "node:fs";
    for (const name of ["甲", "xy", "ab\\nc", "😀", "a (b).", "x/y", "long".repeat(80)]) {
      test("dynamic " + name, () => {
        appendFileSync("seen", JSON.stringify(name) + "\\n");
        expect(name.length).toBeGreaterThan(0);
      });
    }`,
  );
  writeFileSync(
    join(dir, sampleFiles[1]!),
    `
    import { test } from "bun:test";
    test("named", () => {});
    function fail() { throw Error("unlabelled failure"); }
    test("", fail);
    `,
  );
  const result = await runTestGroups("tests", dir, sampleFiles, 2);
  expect(result.ok).toBe(false);
  expect(result.detail).toContain("unlabelled failure");
  const seen = readFileSync(join(dir, "seen"), "utf8").trim().split("\n");
  expect(seen).toHaveLength(7);
});

test("isolated verification bounds concurrency, reports active files and retains failures in plan order", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dn-isolated-"));
  roots.push(dir);
  mkdirSync(join(dir, "tests"));
  const inputs = ["slow", "fast", "next", "last"].map(
    (name) => "./tests/" + name + ".test.ts",
  );
  for (const [i, file] of inputs.entries())
    writeFileSync(
      join(dir, file),
      `import { test, expect } from "bun:test";
       import { appendFileSync } from "node:fs";
       test("isolated-${i}", async () => {
         appendFileSync("events", "start ${i} " + process.pid + "\\n");
         if (${i} === 0) await Bun.sleep(300);
         console.error("private diagnostic");
         appendFileSync("events", "end ${i} " + process.pid + "\\n");
         expect(${i}).toBeGreaterThan(1);
       });`,
    );
  const log: string[] = [];
  const result = await runTestGroups(
    "tests",
    dir,
    inputs,
    2,
    (line) => log.push(line),
    { isolateFiles: true },
  );
  expect(result.ok).toBe(false);
  expect(result.groups.map((g) => g.id)).toEqual(inputs);
  expect(result.groups.map((g) => g.exit)).toEqual([1, 1, 0, 0]);
  expect(result.detail).toContain("(fail) isolated-0");
  expect(result.detail).toContain("(fail) isolated-1");
  expect(result.detail!.indexOf("isolated-0")).toBeLessThan(
    result.detail!.indexOf("isolated-1"),
  );
  expect(log.slice(0, 2).every((line) => line.includes("start"))).toBe(true);
  expect(log[2]).toContain("exit=");
  expect(log.join("\n")).not.toContain("private diagnostic");
  for (const file of inputs) {
    const lines = log.filter((line) => line.includes(file));
    expect(lines[0]).toContain("start");
    expect(lines.at(-1)).toContain("exit=");
  }
  const events = readFileSync(join(dir, "events"), "utf8").trim().split("\n");
  const pids = new Set<string>();
  let running = 0;
  let peak = 0;
  for (const event of events) {
    const [kind, , pid] = event.split(" ");
    pids.add(pid!);
    running += kind === "start" ? 1 : -1;
    peak = Math.max(peak, running);
  }
  expect(events).toHaveLength(8);
  expect(pids.size).toBe(4);
  expect(running).toBe(0);
  expect(peak).toBeLessThanOrEqual(2);
});
