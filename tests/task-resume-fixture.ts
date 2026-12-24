import { afterAll, afterEach, expect } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runDnCli } from "../src/dn/cli-core.ts";
import { gitOrThrow } from "../src/shared/git.ts";

export const roots: string[] = [];
let emptyRepo: string | undefined;
afterAll(() => {
  if (emptyRepo) {
    rmSync(emptyRepo, { recursive: true, force: true });
    emptyRepo = undefined;
  }
});
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

export function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dn-resume-"));
  roots.push(root);
  const cwd = join(root, "repo");
  const ledger = join(root, "state");
  const env = {
    ...process.env,
    HOME: root,
    DEVNORM_STATE_DIR: ledger,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const put = (name: string, data: string) =>
    writeFileSync(join(cwd, name), data);
  const git = (...args: string[]) => gitOrThrow(args, { cwd, env }).trim();
  function invoke(command: string, args: string[], success?: boolean) {
    const res = runDnCli([...command.split(" "), ...args], { cwd, env });
    const ok = res.exitCode === 0;
    if (success !== undefined && ok !== success) {
      throw new Error(
        `dn ${command} exit=${res.exitCode} stdout=${JSON.stringify(res.stdout.slice(-512))}`,
      );
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let parsed: any;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      throw new Error(
        `dn ${command} invalid JSON exit=${res.exitCode} stdout=${JSON.stringify(res.stdout.slice(-512))}`,
      );
    }
    return {
      ...parsed,
      exit: res.exitCode,
    };
  }
  // Setup must succeed. Test subjects can deliberately exercise a denial.
  const request = (command: string, ...args: string[]) => invoke(command, args);
  const cli = (command: string, ...args: string[]) =>
    invoke(command, args, true);
  const save = (message: string) => {
    git("add", ".");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  if (emptyRepo) {
    cpSync(emptyRepo, cwd, { recursive: true });
  } else {
    mkdirSync(cwd);
    git("init", "-qb", "main");
    git("config", "user.name", "Dev");
    git("config", "user.email", "a@example.invalid");
    emptyRepo = mkdtempSync(join(tmpdir(), "dn-empty-"));
    cpSync(cwd, emptyRepo, { recursive: true });
  }
  expect(
    cli("init --project-id demo --quick true --full true --state-dir", ledger)
      .exit,
  ).toBe(0);
  const base = save("base");
  git("switch", "-qc", "feat");
  put("plan.md", "frozen");
  const route = (id = "T1", ...args: string[]) =>
    request(
      "route --task Checkout --core-product --plan-file plan.md --task-id",
      id,
      ...args,
    );
  const prior = (id = "T1", verdict = "PASS") =>
    request(
      "review prior --author A --reviewer D --plan-file plan.md --task",
      id,
      "--verdict",
      verdict,
    );
  const handoff = (...args: string[]) =>
    request("handoff --task T1 --format json", ...args);
  const report = (strict = false, unrun: string[] = [], exit = 0) => {
    const file = join(root, "report.json");
    writeFileSync(
      file,
      JSON.stringify({
        headSha: git("rev-parse", "HEAD"),
        verified: [{ check: "checkout", exit }],
        unrun,
        gaps: ["note"],
      }),
    );
    return request(
      "report check --task T1 --base",
      base,
      "--file",
      file,
      ...(strict ? ["--require-pass"] : []),
    );
  };
  const sign = (verdict = "PASS", id = "T1") => {
    const { candidateId } = cli("candidate pin --author A --task", id);
    const { reviewId } = cli(
      "review open --reviewer R --candidate",
      candidateId,
      "--base",
      base,
    );
    expect(
      cli(
        "review sign --reviewer R --gaps payment --review",
        reviewId,
        "--verdict",
        verdict,
      ).exit,
    ).toBe(0);
    return { candidateId, reviewId };
  };
  return {
    cwd,
    root,
    ledger,
    put,
    git,
    cli: request,
    save,
    base,
    route,
    prior,
    handoff,
    report,
    sign,
  };
}
