import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function useHistoricalPackage(dir: string) {
  const path = join(dir, "package.json");
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  delete pkg.devnormProjection;
  writeFileSync(path, JSON.stringify(pkg));
}

export function historicalSource() {
  const dir = mkdtempSync(join(tmpdir(), "dn-historical-"));
  copyFileSync(
    join(import.meta.dir, "../package.json"),
    join(dir, "package.json"),
  );
  for (const file of [
    "kit",
    "src",
    "spec/generated",
    "spec.lock.json",
    "standard",
    "vendor",
    "delivery",
    "LICENSE",
    "CODE_OF_CONDUCT.md",
    "SUPPORT.md",
    "SECURITY.md",
    "CHANGELOG.md",
  ]) {
    cpSync(join(import.meta.dir, "..", file), join(dir, file), {
      recursive: true,
    });
  }
  symlinkSync(
    join(import.meta.dir, "../node_modules"),
    join(dir, "node_modules"),
    "dir",
  );
  useHistoricalPackage(dir);
  return {
    dir,
    [Symbol.dispose]: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export const approvedCards = [
  "close",
  "debug",
  "design",
  "implement",
  "incident",
  "metrics",
  "prior-review",
  "review",
  "tdd",
  "ui",
  "verify",
  "writing-zh",
];
