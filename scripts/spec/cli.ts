import path from "node:path";
import { runProtocols, syncSpec } from "../../src/spec/sync.ts";

const cmd = process.argv[2] ?? "sync";
const rootDir = path.resolve(import.meta.dir, "../..");

if (cmd === "sync") {
  syncSpec(rootDir);
} else if (cmd === "protocols") {
  const res = runProtocols(rootDir);
  if (res.status === "not_run") {
    process.exit(2);
  }
} else {
  console.error(`Usage: bun scripts/spec/cli.ts <sync|protocols>`);
  process.exit(1);
}
