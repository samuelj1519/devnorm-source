// Short-lived Bun 1.3.11 workers on Apple silicon have trapped during JIT startup.
export const fixtureRuntime =
  process.platform === "darwin" && process.arch === "arm64"
    ? { BUN_JSC_useJIT: process.env.BUN_JSC_useJIT ?? "0" }
    : {};

export function fixtureFailure(
  command: string,
  result: Bun.ReadableSyncSubprocess,
) {
  return new Error(
    `${command} exit=${result.exitCode} signal=${result.signalCode ?? "none"} ` +
      `stderr=${JSON.stringify(result.stderr.toString().slice(-1024))} ` +
      `stdout=${JSON.stringify(result.stdout.toString().slice(-512))}`,
  );
}

export function fixtureJson(
  command: string,
  result: Bun.ReadableSyncSubprocess,
  expectedSuccess?: boolean,
) {
  if (
    result.signalCode ||
    (expectedSuccess !== undefined && result.success !== expectedSuccess)
  )
    throw fixtureFailure(command, result);
  try {
    return JSON.parse(result.stdout.toString());
  } catch {
    throw fixtureFailure(command + " invalid JSON", result);
  }
}
