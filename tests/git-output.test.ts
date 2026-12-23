import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, gitBuffer, gitOrThrow } from "../src/shared/git.ts";

test("Git captures binary blobs, empty output and independent failures", () => {
  const cwd = mkdtempSync(join(tmpdir(), "dn-git-output-"));
  try {
    expect(gitOrThrow(["init", "-q"], { cwd })).toBe("");
    const input = Buffer.from([0, 255, 13, 10, 128, 0]);
    const oid = gitOrThrow(["hash-object", "-w", "--stdin"], {
      cwd,
      input,
    }).trim();
    expect(gitBuffer(["cat-file", "blob", oid], { cwd })).toEqual(input);
    expect(git(["rev-parse", "--verify", "HEAD"], { cwd }).code).not.toBe(0);
    expect(
      gitOrThrow(["hash-object", "--stdin"], { cwd, input: "abc" }).trim(),
    ).toBe(
      gitOrThrow(["hash-object", "--stdin"], {
        cwd,
        input: Buffer.from("abc"),
      }).trim(),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("macOS Git capture is private before launch and rejects oversize output without replay", () => {
  if (process.platform !== "darwin") return;
  const dir = mkdtempSync(join(tmpdir(), "dn-git-probe-"));
  try {
    const result = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        "-e",
        `import {git,gitBuffer} from "./src/shared/git.ts";
         const probe = (body) => ["-e", "const fs=require('node:fs');fs.appendFileSync('calls','x');"+body];
         const cwd = process.env.TMPDIR;
         const stat = git(probe("const s=fs.fstatSync(1);console.log(s.isFile(),s.nlink,s.mode&63)"),{cwd});
         console.log(stat.stdout.trim());
         for (const run of [git,gitBuffer]) {
           try { run(probe("fs.ftruncateSync(1,67108865)"),{cwd}); }
           catch(e) { console.log(e.code); }
         }`,
      ],
      {
        cwd: join(import.meta.dir, ".."),
        env: { ...process.env, TMPDIR: dir, GIT_BIN: process.execPath },
      },
    );
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString().trim().split("\n")).toEqual([
      "true 0 0",
      "ENOBUFS",
      "ENOBUFS",
    ]);
    expect(readdirSync(dir)).toEqual(["calls"]);
    expect(readFileSync(join(dir, "calls"), "utf8")).toBe("xxx");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
