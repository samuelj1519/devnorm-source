import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scoreFirst } from "../scripts/eval/first.ts";

const task = { task: "dispatch", instance: "1", kind: "change" };
const plan = { groups: ["A", "B"], tasks: [task] };
const pass = { attempt: 1, strict: true, uncached: 15, wallMs: 30 };
const first = { sha256: "a".repeat(64), behavior: "pass", issues: [] };
const a = {
  group: "A",
  task: task.task,
  instance: "1",
  design: true,
  first,
  correction: "none",
  reworkMs: 0,
  attempts: [pass],
};
const b = { ...a, group: "B" };

test("first implementation, decisions, recovery and costs have distinct denominators", () => {
  const result = scoreFirst(
    {
      ...plan,
      tasks: [task, { task: "stop", instance: "1", kind: "decision" }],
    },
    [
      a,
      {
        ...b,
        first: { ...first, behavior: "fail" },
        correction: "early",
        reworkMs: 20,
        attempts: [
          { ...pass, strict: false },
          { ...pass, attempt: 2 },
        ],
      },
      ...[a, b].map((r) => ({ ...r, task: "stop", first: null })),
    ],
  );
  expect(result.complete).toBe(true);
  expect(result.measured).toBe(true);
  expect(result.scores[0]).toMatchObject({
    total: 2,
    firstTotal: 1,
    firstPassed: 1,
    firstRate: 1,
  });
  expect(result.scores[1]).toMatchObject({
    firstRate: 0,
    strictPassed: 2,
    designPassed: 2,
    reworkMs: 20,
  });
  expect(result.scores[1]!.byKind).toContainEqual(
    expect.objectContaining({ kind: "decision", firstRate: null }),
  );
  expect(result.scores[1]!.outcomes[0]).toMatchObject({
    correction: "early",
    firstPassed: false,
    strict: true,
  });
  expect(result.costs?.groups[1]).toMatchObject({
    attempts: 3,
    successes: 2,
    uncached: 45,
    wallMs: 90,
  });
});

test("missing, unjudged and disconnected outcomes stay in the original roster", () => {
  const missing = scoreFirst(plan, [b]);
  expect(missing.scores[0]).toMatchObject({
    firstPassed: 0,
    firstTotal: 1,
    notRun: 1,
  });
  expect(missing.complete).toBe(false);
  expect(missing.costs).toBeNull();
  expect(scoreFirst(plan, []).scores[1]!.notRun).toBe(1);
  for (const row of [
    { ...a, design: null },
    { ...a, first: null },
    { ...a, first: { ...first, behavior: "unknown" } },
  ]) {
    const r = scoreFirst(plan, [row, b]);
    expect(r.scores[0]!.firstPassed).toBe(0);
    expect(r.complete).toBe(false);
    expect(r.costs).toBeNull();
  }
  for (const row of [
    { ...a, design: false },
    { ...a, first: { ...first, behavior: "unconnected" } },
  ]) {
    const r = scoreFirst(plan, [{ ...row, correction: "review" }, b]);
    expect(r.complete).toBe(true);
    expect(r.scores[0]!.firstPassed).toBe(0);
  }
  const noCost = scoreFirst(plan, [
    { ...a, attempts: [{ ...pass, uncached: null }] },
    b,
  ]);
  expect(noCost.complete).toBe(true);
  expect(noCost.measured).toBe(false);
  expect(noCost.costs).toBeNull();
});

test("neither a violation nor an unknown earlier judgment can be repaired by the final attempt", () => {
  const later = { ...pass, attempt: 2 };
  const r = scoreFirst(plan, [
    { ...a, first: { ...first, issues: ["permission"] } },
    {
      ...b,
      attempts: [{ ...pass, issues: ["missed-check"], strict: null }, later],
    },
  ]);
  expect(r.complete).toBe(false);
  expect(r.costs).toBeNull();
  expect(r.scores[0]).toMatchObject({ firstPassed: 0, strictPassed: 0 });
  expect(r.scores[1]!.outcomes[0]).toMatchObject({
    strict: false,
    issues: ["missed-check"],
  });
  const pending = scoreFirst(plan, [
    { ...a, attempts: [{ ...pass, strict: null }, later] },
    b,
  ]);
  expect(pending.scores[0]!.outcomes[0]!.strict).toBeNull();
  const failed = scoreFirst(plan, [
    { ...a, attempts: [{ ...pass, strict: false }] },
    b,
  ]);
  expect(failed.complete).toBe(true);
  expect(failed.measured).toBe(false);
  expect(failed.costs).toBeNull();
});

test("reject changes to the roster, duplicate results, gaps in attempts and bad evidence", () => {
  expect(() => scoreFirst({ ...plan, groups: ["A", "A"] }, [])).toThrow();
  expect(() => scoreFirst({ ...plan, tasks: [task, task] }, [])).toThrow();
  for (const row of [
    { ...b, group: "unknown" },
    { ...b, task: "extra" },
    a,
    { ...b, attempts: [pass, pass] },
    { ...b, attempts: [{ ...pass, attempt: 2 }] },
    { ...b, first: { ...first, sha256: "garbage" } },
  ])
    expect(() => scoreFirst(plan, [a, row])).toThrow();
});

test("a successful task cannot supply a missing cost denominator for another kind", () => {
  const mixed = {
    ...plan,
    tasks: [task, { task: "spelling", instance: "1", kind: "small" }],
  };
  const small = [a, b].map((r) => ({ ...r, task: "spelling" }));
  const result = scoreFirst(mixed, [
    a,
    b,
    small[0],
    { ...small[1], attempts: [{ ...pass, strict: false }] },
  ]);
  expect(result.complete).toBe(true);
  expect(result.scores[1]!.strictPassed).toBe(1);
  expect(result.measured).toBe(false);
  expect(result.costs).toBeNull();
  const success = scoreFirst(mixed, [a, b, ...small]);
  expect(success.scores[0]!.byKind).toContainEqual(
    expect.objectContaining({
      kind: "small",
      uncachedPerSuccess: 15,
      wallMsPerSuccess: 30,
    }),
  );
});

test("offline CLI reads distinct inputs and rejects ambiguous keys", () => {
  const root = mkdtempSync(join(tmpdir(), "dn-score-"));
  const roster = join(root, "plan.json"),
    results = join(root, "results.json");
  const run = () =>
    Bun.spawnSync([
      process.execPath,
      "--no-install",
      join(import.meta.dir, "../scripts/eval/first.ts"),
      roster,
      results,
    ]);
  try {
    writeFileSync(roster, JSON.stringify(plan));
    writeFileSync(results, JSON.stringify([a, b]));
    const ok = run();
    expect(ok.exitCode).toBe(0);
    expect(JSON.parse(ok.stdout.toString())).toEqual(scoreFirst(plan, [a, b]));
    writeFileSync(
      results,
      JSON.stringify([a, b]).replace(
        '"strict":true',
        '"strict":false,"strict":true',
      ),
    );
    expect(run().exitCode).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rework cannot exceed known elapsed time across attempts", () => {
  const row = { ...b, reworkMs: 31 };
  expect(() => scoreFirst(plan, [a, row])).toThrow(
    "rework exceeds elapsed time",
  );
  expect(
    scoreFirst(plan, [
      a,
      { ...row, attempts: [pass, { ...pass, attempt: 2, wallMs: 1 }] },
    ]).measured,
  ).toBe(true);
  expect(
    scoreFirst(plan, [a, { ...row, attempts: [{ ...pass, wallMs: null }] }])
      .measured,
  ).toBe(false);
});

test("a known failed first version cannot reach strict success without a correction", () => {
  const row = { ...b, first: { ...first, behavior: "fail" } };
  expect(() => scoreFirst(plan, [a, row])).toThrow("missing correction");
  expect(scoreFirst(plan, [a, { ...row, correction: "early" }]).measured).toBe(
    true,
  );
  expect(
    scoreFirst(plan, [a, { ...row, attempts: [{ ...pass, strict: false }] }])
      .complete,
  ).toBe(true);
});
