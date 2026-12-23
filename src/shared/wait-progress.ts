import { Worker } from "node:worker_threads";

type WaitPhase =
  | "integration checks"
  | "landing checks"
  | "pre-push checks"
  | "commit checks"
  | "source push"
  | "kit push";

// A timer on the caller's event loop cannot run during spawnSync.
const timer = `
  const { phase, intervalMs } = require("node:worker_threads").workerData;
  const { writeSync } = require("node:fs");
  const start = performance.now();
  const tick = setInterval(() => {
    const seconds = Math.round((performance.now() - start) / 1000);
    try {
      writeSync(2, "[devnorm] " + phase + " still running (" + seconds + "s)\\n");
    } catch {
      clearInterval(tick);
    }
  }, intervalMs);
`;

export function withWaitProgress<T>(
  phase: WaitPhase,
  run: () => T,
  intervalMs = 30_000,
): T {
  let worker: Worker;
  try {
    worker = new Worker(timer, {
      eval: true,
      workerData: { phase, intervalMs },
    });
    worker.on("error", () => {});
    worker.unref();
  } catch {
    return run();
  }
  try {
    return run();
  } finally {
    void worker.terminate().catch(() => {});
  }
}
