import { availableParallelism } from "node:os";
import { runCheckedStepAsync } from "../shared/diagnostic.ts";

export function testJobs() {
  const limit = Number(process.env.DEVNORM_TEST_JOBS);
  if (Number.isInteger(limit) && limit >= 1 && limit <= 12) return limit;
  const cores = availableParallelism();
  if (cores >= 16) return 12;
  if (cores >= 12) return 10;
  if (cores >= 8) return 6;
  return cores >= 6 ? 3 : cores >= 3 ? 2 : 1;
}

const HEAVY_SUITES = [
  "task-delivery",
  "workflow-properties",
  "reliability-r4",
  "task-resume",
  "task-resume-inheritance",
  "task-resume-association",
  "task-resume-staged",
  "task-resume-restoration",
  "task-resume-edits",
  "release-intent",
  "release-intent-atomic",
  "release-intent-recovery",
  "release-intent-properties",
  "acceptance",
  "reliability-r5",
  "reliability-v14x",
  "reliability-r2",
  "reliability-r3",
  "dn",
  "kit-build-release",
  "delivery-properties",
] as const;

export function testGroups(
  files: string[],
  jobs: number,
): { id: string; files: string[] }[] {
  const rest = new Set(files);
  const lanes = Math.min(rest.size, jobs);
  if (lanes <= 0) return [];
  const ordinary = Array.from({ length: lanes }, () => [] as string[]);
  let i = 0;
  const push = (file: string) => {
    const pass = Math.floor(i / lanes);
    const col = i % lanes;
    const lane = pass % 2 === 0 ? col : lanes - 1 - col;
    ordinary[lane]!.push(file);
    i++;
  };
  // Spread known heavy suites across separate lanes in snake order so pass 2 pairs with tail lanes.
  if (lanes > 1) {
    for (const id of HEAVY_SUITES) {
      const file = "./tests/" + id + ".test.ts";
      if (rest.delete(file)) push(file);
    }
  }
  for (const path of rest) ordinary[i++ % lanes]!.push(path);
  return ordinary.map((laneFiles, n) => ({
    id: lanes > 1 ? `other-${n + 1}` : "all",
    files: laneFiles,
  }));
}

export async function runTestGroups(
  id: string,
  cwd: string,
  files: string[],
  jobs: number,
  progress?: (message: string) => void,
  options: { isolateFiles?: boolean } = {},
) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const groups = testGroups(files, jobs);
  // Start the first file of each lane together when isolating one file per process.
  const selection = options.isolateFiles
    ? groups
        .flatMap((group) =>
          group.files.map((file, index) => ({
            ...group,
            index,
            files: [file],
            id: file,
          })),
        )
        .sort((a, b) => a.index - b.index)
    : groups;
  const running = new Set<string>();
  if (!selection.length)
    return {
      id,
      ok: false,
      exit: 1,
      elapsedMs: elapsed(),
      groups: [],
      detail: "No test files selected",
    };
  function notify(message: string) {
    try {
      progress?.(message);
    } catch {
      // Losing a progress listener must not interrupt a running group.
    }
  }
  const announce = () =>
    notify(
      `[devnorm] ${id} ${Math.round(elapsed() / 1000)}s running ${[...running].join(", ")}`,
    );
  async function run(group: (typeof groups)[number]) {
    const label = options.isolateFiles
      ? JSON.stringify(group.files[0])
      : group.id;
    running.add(label);
    if (options.isolateFiles) notify(`[devnorm] ${id} start ${label}`);
    const before = performance.now();
    const { exit, detail } = await runCheckedStepAsync(
      id,
      [process.execPath, "--no-install", "test", ...group.files],
      cwd,
    ).catch((error) => ({
      exit: 1,
      detail: `test process could not start: ${String(error).slice(0, 500)}`,
    }));
    const elapsedMs = Math.round(performance.now() - before);
    running.delete(label);
    notify(
      `[devnorm] ${id} ${label} files=${group.files.length} elapsed=${elapsedMs}ms exit=${exit}`,
    );
    return {
      summary: { id: group.id, files: group.files.length, exit, elapsedMs },
      detail,
    };
  }

  // Reuse free workers without letting completion order change the first failure.
  const results: Awaited<ReturnType<typeof run>>[] = [];
  let next = 0;
  async function worker() {
    while (next < selection.length) {
      const index = next++;
      results[index] = await run(selection[index]!);
    }
  }
  const timer = progress && setInterval(announce, 30000);
  try {
    const workers = groups.map(() => worker());
    if (!options.isolateFiles) announce();
    await Promise.all(workers);
    const failures = results.filter((r) => r.summary.exit !== 0);
    return {
      id,
      ok: !failures.length,
      exit: failures[0]?.summary.exit ?? 0,
      elapsedMs: elapsed(),
      groups: results.map((r) => r.summary),
      detail: failures.map((r) => r.detail).join("\n") || undefined,
    };
  } finally {
    if (timer) clearInterval(timer);
  }
}
