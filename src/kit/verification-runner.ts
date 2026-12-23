import { availableParallelism } from "node:os";
import { join } from "node:path";
import { sha256File } from "../shared/hash.ts";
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

// Bun -t silently omits anonymous tests. A changed suite runs unfiltered
// until native discovery, stable titles and fixture isolation are rechecked.
const reviewedSuites: ReadonlyMap<string, string> = new Map([
  [
    "./tests/task-resume.test.ts",
    "66dae8d346a7f893e75241f5aae3b95d8a612a6bbab7a83d836be2e2cedc33c9",
  ],
  [
    "./tests/release-intent.test.ts",
    "283016374f91c050fadbabb5b8d457302d9e6b8d5d62d7259340de3fdb4f766a",
  ],
]);

export function testGroups(
  files: string[],
  jobs: number,
  cwd = process.cwd(),
  reviewed = reviewedSuites,
) {
  const rest = new Set(files);
  const groups: { id: string; files: string[]; pattern?: string }[] = [];
  for (const id of ["task-resume", "release-intent"]) {
    if (groups.length >= jobs - 1) break;
    const path = "./tests/" + id + ".test.ts";
    if (!rest.delete(path)) continue;
    const count =
      id === "task-resume"
        ? Math.max(1, Math.round(jobs * 0.4))
        : jobs >= 6
          ? 2
          : 1;
    if (count === 1 || reviewed.get(path) !== sha256File(join(cwd, path)))
      groups.push({ id, files: [path] });
    else {
      // Measured suite timings favor these periods. Disjoint ranges cover every remainder.
      const period = Math.max(count, id === "task-resume" ? 7 : 10);
      for (let i = 0; i < count; i++) {
        const first = Math.ceil((i * period) / count);
        const last = Math.ceil(((i + 1) * period) / count) - 1;
        groups.push({
          id: `${id}-${i + 1}`,
          files: [path],
          pattern: `^(?:[\\s\\S]{${period}})*[\\s\\S]{${first},${last}}$`,
        });
      }
    }
  }
  const lanes = Math.min(rest.size, jobs - groups.length);
  const ordinary = Array.from({ length: lanes }, () => [] as string[]);
  let i = 0;
  // Start the longest unsplit suites in separate lanes even when files are added.
  if (lanes > 1) {
    for (const id of [
      "task-delivery",
      "workflow-properties",
      "reliability-r4",
    ]) {
      const file = "./tests/" + id + ".test.ts";
      if (rest.delete(file)) ordinary[i++ % lanes]!.push(file);
    }
  }
  for (const path of rest) ordinary[i++ % lanes]!.push(path);
  for (const [n, files] of ordinary.entries())
    groups.push({
      id: lanes > 1 ? `other-${n + 1}` : groups.length ? "other" : "all",
      files,
    });
  return groups;
}

export async function runTestGroups(
  id: string,
  cwd: string,
  files: string[],
  jobs: number,
  progress?: (message: string) => void,
  reviewed = reviewedSuites,
) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const selection = testGroups(files, jobs, cwd, reviewed);
  const running = new Set(selection.map((group) => group.id));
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
  announce();
  const timer = progress && setInterval(announce, 30000);
  try {
    const results = await Promise.all(
      selection.map(async (group) => {
        const before = performance.now();
        const { exit, detail } = await runCheckedStepAsync(
          id,
          [
            process.execPath,
            "--no-install",
            "test",
            ...group.files,
            ...(group.pattern ? ["-t", group.pattern] : []),
          ],
          cwd,
        ).catch((error) => ({
          exit: 1,
          detail: `test process could not start: ${String(error).slice(0, 500)}`,
        }));
        const elapsedMs = Math.round(performance.now() - before);
        running.delete(group.id);
        notify(
          `[devnorm] ${id} ${group.id} files=${group.files.length} elapsed=${elapsedMs}ms exit=${exit}`,
        );
        return {
          summary: { id: group.id, files: group.files.length, exit, elapsedMs },
          detail,
        };
      }),
    );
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
