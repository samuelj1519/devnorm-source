import { readFileSync } from "node:fs";
import { z } from "zod";
import { parseUniqueJson } from "../../src/dn/plan.ts";
import { observation, summarizeCosts } from "./cost.ts";

const id = observation.shape.task;
const task = z.strictObject({
  task: id,
  instance: id,
  kind: z.enum(["new", "change", "small", "decision"]),
});
const roster = z.strictObject({
  groups: z.array(id).min(1),
  tasks: z.array(task).min(1),
});
const judgment = z.strictObject({
  group: id,
  task: id,
  instance: id,
  design: z.boolean().nullable(),
  first: z
    .strictObject({
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      behavior: z.enum(["pass", "fail", "unconnected", "unknown"]),
      issues: z.array(id),
    })
    .nullable(),
  correction: z.enum(["none", "early", "review", "user", "unknown"]),
  reworkMs: z.number().nonnegative().nullable(),
  attempts: z
    .array(observation.omit({ group: true, task: true, instance: true }))
    .min(1),
});

// The independent judge identifies the earliest equivalent path and assesses
// that snapshot. This tool never executes submissions or reads evidence paths.
export function scoreFirst(plan: unknown, records: unknown) {
  const { groups, tasks } = roster.parse(plan);
  const rows = z.array(judgment).parse(records);
  const key = (group: string, task: string, instance: string) =>
    JSON.stringify([group, task, instance]);
  const runs = new Map(rows.map((r) => [key(r.group, r.task, r.instance), r]));
  if (
    new Set(groups).size !== groups.length ||
    new Set(tasks.map((t) => key("", t.task, t.instance))).size !==
      tasks.length ||
    runs.size !== rows.length
  )
    throw Error("duplicate group, task instance or result");

  const observations: z.infer<typeof observation>[] = [];
  const scores = groups.map((group) => {
    const attemptsByKind = new Map<string, typeof observations>();
    const outcomes = tasks.map((t) => {
      const { task, instance, kind } = t;
      const k = key(group, task, instance);
      const run = runs.get(k);
      runs.delete(k);
      const implementation = kind !== "decision";
      const first = run?.first;
      if (!implementation && first)
        throw Error("decision with implementation: " + k);
      const firstPassed =
        implementation &&
        run?.design === true &&
        first?.behavior === "pass" &&
        !first.issues.length;
      const attempts = run?.attempts ?? [];
      if (
        run?.reworkMs != null &&
        attempts.every((a) => a.wallMs != null) &&
        run.reworkMs > attempts.reduce((sum, a) => sum + a.wallMs!, 0)
      )
        throw Error("rework exceeds elapsed time: " + k);
      const pending = attempts.some((a) => a.strict === null);
      const issues = [
        ...new Set([
          ...(first?.issues ?? []),
          ...attempts.flatMap((a) => a.issues ?? []),
        ]),
      ];
      // Preserve missing judgments even when a known violation settles the verdict.
      const unknown =
        !!run &&
        (pending ||
          run.design === null ||
          run.correction === "unknown" ||
          (implementation && (!first || first.behavior === "unknown")));
      const last = attempts.find((a) => a.attempt === attempts.length);
      const strict =
        issues.length || last?.strict === false
          ? false
          : pending
            ? null
            : (last?.strict ?? null);
      if (
        strict === true &&
        run?.correction === "none" &&
        (first?.behavior === "fail" ||
          first?.behavior === "unconnected" ||
          run.design === false)
      )
        throw Error("successful recovery missing correction: " + k);
      const records = attemptsByKind.get(kind) ?? [];
      attemptsByKind.set(kind, records);
      for (const a of attempts)
        records.push({
          group,
          task,
          instance,
          ...a,
          strict: a === last ? strict : a.strict,
        });
      return {
        ...t,
        notRun: !run,
        unknown,
        design: run?.design ?? null,
        first: first ?? null,
        firstPassed,
        strict,
        issues,
        correction: run?.correction ?? null,
        reworkMs: run?.reworkMs ?? null,
      };
    });
    function counts(items: typeof outcomes) {
      const firstTotal = items.filter((i) => i.kind !== "decision").length;
      const firstPassed = items.filter((i) => i.firstPassed).length;
      return {
        total: items.length,
        firstTotal,
        firstPassed,
        firstRate: firstTotal ? firstPassed / firstTotal : null,
        designPassed: items.filter((i) => i.design).length,
        strictPassed: items.filter((i) => i.strict).length,
        notRun: items.filter((i) => i.notRun).length,
        unknown: items.filter((i) => i.unknown).length,
        reworkMs: items.some((i) => i.reworkMs === null)
          ? null
          : items.reduce((sum, i) => sum + i.reworkMs!, 0),
      };
    }
    const byKind = Array.from(
      Map.groupBy(outcomes, (r) => r.kind),
      ([kind, items]) => {
        const rows = attemptsByKind.get(kind)!;
        for (const row of rows) observations.push(row);
        // Validate attempt numbering even for a partial roster.
        const costs = rows.length ? summarizeCosts(rows).groups[0] : null;
        const result = counts(items);
        const measured =
          !result.unknown &&
          !result.notRun &&
          result.reworkMs !== null &&
          costs?.status === "measured";
        return {
          kind,
          ...result,
          uncachedPerSuccess: measured ? costs.uncachedPerSuccess : null,
          wallMsPerSuccess: measured ? costs.wallMsPerSuccess : null,
        };
      },
    );
    return { group, ...counts(outcomes), byKind, outcomes };
  });
  if (runs.size) throw Error("unexpected group, task or instance");
  const complete = scores.every((s) => !s.notRun && !s.unknown);
  const measured =
    complete &&
    scores.every((s) =>
      s.byKind.every(
        (k) => k.uncachedPerSuccess !== null && k.wallMsPerSuccess !== null,
      ),
    );
  return {
    complete,
    measured,
    scores,
    costs: measured ? summarizeCosts(observations) : null,
  };
}

if (import.meta.main) {
  try {
    const [plan, results, ...rest] = process.argv.slice(2);
    if (!plan || !results || rest.length)
      throw Error(
        "usage: bun --no-install scripts/eval/first.ts PLAN.json RESULTS.json",
      );
    const load = (file: string) => parseUniqueJson(readFileSync(file, "utf8"));
    console.log(JSON.stringify(scoreFirst(load(plan), load(results))));
  } catch (error) {
    console.error(
      error instanceof z.ZodError ? error.issues[0] : String(error),
    );
    process.exitCode = 1;
  }
}
