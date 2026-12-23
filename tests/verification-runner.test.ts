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
import { sha256File } from "../src/shared/hash.ts";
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

test("expensive title lengths run separately until their own suite changes", () => {
  const cwd = mkdtempSync(join(tmpdir(), "dn-balance-"));
  roots.push(cwd);
  mkdirSync(join(cwd, "tests"));
  // Lengths with high cumulative runtimes that collided under modulo 5 or 2.
  const samples = new Map([
    [files[0]!, [79, 76, 89, 80, 70]],
    [files[1]!, [98, 102]],
  ]);
  const reviewed = new Map<string, string>();
  for (const file of samples.keys()) {
    writeFileSync(join(cwd, file), file);
    reviewed.set(file, sha256File(join(cwd, file)));
  }
  const groups = () => testGroups([...samples.keys()], 12, cwd, reviewed);
  for (const [file, lengths] of samples) {
    const patterns = groups()
      .filter((g) => g.files.includes(file))
      .map((g) => new RegExp(g.pattern!));
    expect(patterns).toHaveLength(lengths.length);
    const assigned = lengths.map((n) => {
      const matches = patterns.filter((p) => p.test("x".repeat(n)));
      expect(matches).toHaveLength(1);
      return matches[0];
    });
    expect(new Set(assigned).size).toBe(lengths.length);
    writeFileSync(join(cwd, file), "changed");
    const fallback = groups().filter((g) => g.files.includes(file));
    expect(fallback).toHaveLength(1);
    expect(fallback[0]!.pattern).toBeUndefined();
  }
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
  expect(progress.join("\n")).toContain("task-resume");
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

test("partitioned runs preserve native discovery, dynamic titles and every failing worker", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dn-partition-"));
  roots.push(dir);
  mkdirSync(join(dir, "tests"));
  for (const [i, file] of files.entries()) {
    writeFileSync(
      join(dir, file),
      `
      import { test, expect } from "bun:test";
      import { appendFileSync } from "node:fs";
      for (const name of ["甲", "xy", "ab\\nc", "😀", "a (b).", "x/y", "long".repeat(80)]) {
        test("dynamic " + name, () => {
          appendFileSync("seen", JSON.stringify([${i},name])+"\\n");
          expect(${i}).toBeGreaterThan(1);
        });
      }`,
    );
  }
  const seen = () =>
    readFileSync(join(dir, "seen"), "utf8").trim().split("\n").sort();
  const native = Bun.spawnSync(
    [process.execPath, "--no-install", "test", "./tests/"],
    { cwd: dir },
  );
  expect(native.exitCode).toBe(1);
  const reference = seen();
  expect(reference).toHaveLength(28);
  const reviewed = new Map(files.map((f) => [f, sha256File(join(dir, f))]));
  for (const jobs of [4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    writeFileSync(join(dir, "seen"), "");
    const result = await runTestGroups("tests", dir, files, jobs, undefined, {
      reviewed,
    });
    expect(result.ok).toBe(false);
    expect(result.groups.length).toBeLessThanOrEqual(jobs);
    expect(result.groups.filter((g) => g.exit !== 0).length).toBeGreaterThan(2);
    expect(seen()).toEqual(reference);
  }
  writeFileSync(join(dir, "seen"), "");
  const isolated = await runTestGroups("tests", dir, files, 5, undefined, {
    reviewed,
    isolateFiles: true,
  });
  expect(isolated.ok).toBe(false);
  expect(isolated.groups.map((g) => g.id)).toEqual([
    "task-resume-1",
    "task-resume-2",
    ...files.slice(1),
  ]);
  expect(seen()).toEqual(reference);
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

test("a passing shard cannot hide an unnamed failure from the native runner", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "dn-unnamed-"));
  roots.push(cwd);
  mkdirSync(join(cwd, "tests"));
  for (const file of files.slice(0, 2)) {
    for (const registration of [
      "test(fail)",
      'test("",fail)',
      'test([""].join(""),fail)',
      "function register(t){ t(fail) } register(test)",
      "const runner={test}; runner.test(fail)",
    ]) {
      writeFileSync(
        join(cwd, file),
        `
        import {test} from "bun:test";
        for (const suffix of ["a", "aa", "aaa", "aaaa", "aaaaa"]) test("named " + suffix, () => {});
        function fail(){throw Error("unlabelled failure")}
        ${registration};
      `,
      );
      const result = await runTestGroups("tests", cwd, [file], 12);
      expect(result.ok).toBe(false);
      expect(result.groups).toHaveLength(1);
      expect(result.detail).toContain("unlabelled failure");
    }
  }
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
