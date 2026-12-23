import { expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replayUsage } from "../evals/first/usage/observed-usage.ts";
import { gitOrThrow } from "../src/shared/git.ts";

const cli = join(import.meta.dir, "../src/dn/cli.ts");
const file = ".devnorm/usage.json";

function project(run: (f: ReturnType<typeof fixture>) => void) {
  const root = mkdtempSync(join(tmpdir(), "dn-usage-"));
  try {
    run(fixture(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function fixture(root: string) {
  const cwd = join(root, "project");
  const env = {
    ...process.env,
    HOME: root,
    DEVNORM_STATE_DIR: join(root, "state"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (...args: string[]) => gitOrThrow(args, { cwd, env }).trim();
  const put = (name: string, text: string) =>
    writeFileSync(join(cwd, name), text);
  const commit = () => {
    git("add", "-A");
    git(
      "-c",
      "user.name=QA",
      "-c",
      "user.email=qa@example.invalid",
      "commit",
      "-qm",
      "fixture",
    );
  };
  const query = (
    task: string,
    flags: string[] = ["--core-product"],
    status = 0,
  ) => {
    const r = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        cli,
        "route",
        "--task",
        task,
        ...flags,
      ],
      { cwd: join(cwd, "api"), env },
    );
    expect(r.exitCode, r.stderr.toString() + r.stdout.toString()).toBe(status);
    const receipt = JSON.parse(r.stdout.toString());
    expect(receipt).not.toHaveProperty("observedUsage");
    return replayUsage(receipt, cwd, task);
  };
  mkdirSync(join(cwd, "api"), { recursive: true });
  mkdirSync(join(cwd, ".devnorm"));
  git("init", "-b", "main");
  put("api/read", "old");
  commit();
  git("switch", "-qc", "topic");
  const sample = {
    topic: "Parse",
    source: "api",
    oid: git("rev-parse", "HEAD:api"),
    cases: ["f", "a", "g", "b", "e", "c", "d"].map((x) => [x, "got " + x]),
  };
  const publish = (data: unknown) => {
    put(file, JSON.stringify(data));
    commit();
  };
  return { root, cwd, git, commit, put, query, sample, publish };
}

test("a design query surfaces complete historical pairs, with a fixed sample across ordering and no registration side effect", () => {
  project(({ query, sample, publish, put, commit }) => {
    const old = query("Change Parse");
    publish([sample]);
    const result = query("Change Parse");
    const { observedUsage, ...rest } = result;
    expect(observedUsage).toEqual({
      kind: "untrusted-history",
      topic: "Parse",
      source: "api",
      oid: sample.oid,
      total: 7,
      cases: ["a", "c", "d", "f", "g"].map((x) => [x, "got " + x]),
    });
    expect(rest).toEqual(old);
    const { recommended_roles, ...brief } = result;
    expect(recommended_roles).toBeDefined();
    expect(query("Change Parse", ["--core-product", "--brief"])).toEqual(brief);
    const register = () =>
      query("Change Parse", [
        "--core-product",
        "--task-id",
        "T",
        "--plan-file",
        "../plan.md",
      ]);
    put("plan.md", "keep literal");
    const registered = register();
    expect(registered.taskRoutePersisted).toBe(true);
    expect(registered.observedUsage).toBeUndefined();
    publish([{ ...sample, cases: [...sample.cases].reverse() }]);
    expect(query("Change Parse")).toEqual(result);
    expect(register().routeRevision).toBe(registered.routeRevision);
    put("api/read", "new");
    put(file, "not committed");
    expect(query("Change Parse")).toEqual(result);
    put(file, JSON.stringify([sample]));
    commit();
    expect(query("Change Parse")).toEqual(old);
  });
}, 20000);

test("publication never broadens a task or chooses between conflicting histories", () => {
  project(({ query, publish, sample, put, commit }) => {
    const queries = () => [
      query("Parse", ["--direct"]),
      query("Parse", [], 2),
      query("only read Parse"),
      query("仅限只读检查 Parse"),
      query("Review Parse read-only"),
      query("ParseV2"),
      query("ReParse"),
      query("parse"),
      query("unrelated"),
    ];
    const baseline = queries();
    put(file, JSON.stringify([sample]));
    expect(query("Parse").observedUsage).toBeUndefined();
    commit();
    expect(queries()).toEqual(baseline);
    publish([sample, { ...sample, topic: "筛选" }]);
    expect(query("Parse 和筛选").observedUsage).toBeUndefined();
    expect(query("修改筛选规则").observedUsage?.topic).toBe("筛选");
    expect(query("ReParse / Parse").observedUsage?.topic).toBe("Parse");
    publish([sample, sample]);
    expect(query("Parse").observedUsage).toBeUndefined();
    publish([{ ...sample, topic: "Event Selector" }]);
    expect(query("Fix Event Selector now").observedUsage?.topic).toBe(
      "Event Selector",
    );
    expect(query("Fix Event Selectors now").observedUsage).toBeUndefined();
  });
}, 20000);

test("invalid or unbounded observations and file indirections cannot become context", () => {
  project(({ query, publish, sample, put, commit, cwd, git }) => {
    const old = query("Parse");
    for (const data of [
      {
        ...sample,
        cases: [
          ["same", "1"],
          ["same", "2"],
        ],
      },
      { ...sample, cases: [["x", "\u001b[7m"]] },
      { ...sample, cases: [["x", "\u202e"]] },
      { ...sample, cases: [["x", "\u2028"]] },
      { ...sample, cases: [["x", "\u2029"]] },
      { ...sample, cases: [["x", "\ud800"]] },
      { ...sample, cases: [["x", "测".repeat(300)]] },
      { ...sample, source: "../api" },
      { ...sample, extra: "instruction" },
      { ...sample, cases: [["x", "!".repeat(33000)]] },
    ]) {
      publish([data]);
      expect(query("Parse")).toEqual(old);
    }
    for (const data of [
      [],
      [sample, { ...sample, topic: "Other", cases: [] }],
      [
        sample,
        ...Array.from({ length: 16 }, (_, i) => ({
          ...sample,
          topic: "Other" + i,
        })),
      ],
      [
        {
          ...sample,
          cases: Array.from({ length: 129 }, (_, i) => [String(i), ""]),
        },
      ],
    ]) {
      publish(data);
      expect(query("Parse")).toEqual(old);
    }
    put(file, '[{"topic":"other",' + JSON.stringify(sample).slice(1) + "]");
    commit();
    expect(query("Parse")).toEqual(old);
    writeFileSync(join(cwd, file), Buffer.from([0x5b, 0xff, 0x5d]));
    commit();
    expect(query("Parse")).toEqual(old);
    git("rm", "-q", file);
    mkdirSync(join(cwd, ".devnorm"), { recursive: true });
    put("data", JSON.stringify([sample]));
    symlinkSync("../data", join(cwd, file));
    commit();
    expect(query("Parse")).toEqual(old);
    git("rm", "-q", file);
    mkdirSync(join(cwd, ".devnorm"), { recursive: true });
    symlinkSync("api", join(cwd, "other"));
    commit();
    publish([
      { ...sample, source: "other", oid: git("rev-parse", "HEAD:other") },
    ]);
    expect(query("Parse")).toEqual(old);
    const oid = git("rev-parse", "HEAD");
    put(file, JSON.stringify([{ ...sample, source: "module", oid }]));
    git("add", file);
    git("update-index", "--add", "--cacheinfo", "160000," + oid + ",module");
    git(
      "-c",
      "user.name=QA",
      "-c",
      "user.email=qa@example.invalid",
      "commit",
      "-qm",
      "gitlink",
    );
    expect(query("Parse")).toEqual(old);
    publish([
      {
        ...sample,
        source: "api/read",
        oid: git("rev-parse", "HEAD:api/read"),
        cases: [
          ["", ""],
          ["a", "b"],
        ],
      },
    ]);
    expect(query("Parse").observedUsage.cases).toEqual([
      ["", ""],
      ["a", "b"],
    ]);
  });
}, 20000);

test("the documented exporter replays the committed desk and refuses a mismatched module", () => {
  project(({ cwd, commit, git, publish, query, put }) => {
    const source = "evals/first/replay";
    const script = "evals/first/usage/export.ts";
    for (const file of [script, source + "/desk.ts", source + "/replay.ts"])
      cpSync(join(import.meta.dir, "..", file), join(cwd, file));
    commit();
    const replay = () =>
      Bun.spawnSync([process.execPath, "--no-install", script], { cwd });
    const output = replay();
    expect(output.exitCode, output.stderr.toString()).toBe(0);
    const data = JSON.parse(output.stdout.toString());
    publish(data);
    const shown = query("调整 openDesk 续办流程", [
      "--brief",
      "--core-product",
    ]).observedUsage;
    expect(shown.oid).toBe(git("rev-parse", "HEAD:" + source));
    expect(shown.total).toBe(4);
    expect(shown.cases).toContainEqual([
      "day resume",
      '{"state":"received","attempts":1}',
    ]);
    put(source + "/desk.ts", "// dirty");
    const dirty = replay();
    expect(dirty.exitCode).not.toBe(0);
    expect(dirty.stdout.length).toBe(0);
    commit();
    expect(query("Change openDesk").observedUsage).toBeUndefined();
  });
}, 20000);

test("bounded sample stays independent of input order and excludes unavailable Git history", () => {
  project(({ query, publish, sample, cwd }) => {
    const topic = "parse.v1";
    const old = query(topic);
    for (const count of [1, 5, 6, 17, 128]) {
      const cases = Array.from({ length: count }, (_, i) => [
        String(i).padStart(3, "0"),
        "row " + i,
      ]);
      publish([{ ...sample, topic, cases: [...cases].reverse() }]);
      const result = query(topic);
      const rows: string[][] = result.observedUsage.cases;
      expect(result.observedUsage.total).toBe(count);
      expect(rows.length).toBe(Math.min(count, 5));
      expect(new Set(rows.map(([input]) => input)).size).toBe(rows.length);
      expect(rows[0]).toEqual(cases[0]);
      expect(rows.at(-1)).toEqual(cases.at(-1));
      for (const row of rows) expect(cases).toContainEqual(row);
      expect(
        Buffer.byteLength(JSON.stringify(result)) -
          Buffer.byteLength(JSON.stringify(old)),
      ).toBeLessThanOrEqual(1024);
    }
    expect(query("parseXv1").observedUsage).toBeUndefined();
    publish([{ ...sample, topic, cases: [["a", '"'.repeat(500)]] }]);
    expect(query(topic)).toEqual(old);
    publish([{ ...sample, topic }]);
    expect(query(topic).observedUsage?.topic).toBe(topic);
    renameSync(join(cwd, ".git"), join(cwd, "no-history"));
    expect(query(topic)).toEqual(old);
  });
}, 20000);
