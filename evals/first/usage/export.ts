import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const cwd = resolve(import.meta.dir, "../../..");
const source = "evals/first/replay";
const calls = [
  ["day", "resume"],
  ["day", "stop"],
  ["day", "view"],
  ["night", "resume"],
] as const;

function git(...args: string[]) {
  return execFileSync(
    "git",
    ["--no-optional-locks", "--no-lazy-fetch", "--no-replace-objects", ...args],
    { cwd },
  );
}

const oid = git("rev-parse", "--verify", `HEAD:${source}`).toString().trim();
for (const name of ["desk.ts", "replay.ts"]) {
  const path = resolve(cwd, source, name);
  const committed = git("cat-file", "blob", `${oid}:${name}`);
  if (!lstatSync(path).isFile() || !readFileSync(path).equals(committed)) {
    throw new Error(
      `Replay in a clean checkout where ${source}/${name} matches HEAD.`,
    );
  }
}

const { openDesk } = await import("../replay/desk.ts");
const { replay } = await import("../replay/replay.ts");
const cases = calls.map(([id, action]) => {
  const { state, attempts } = replay(openDesk, id, action);
  return [
    `${id} ${action}`,
    JSON.stringify({ state: state[id], attempts: attempts.length }),
  ];
});

console.log(
  JSON.stringify([{ topic: "openDesk", source, oid, cases }], null, 2),
);
