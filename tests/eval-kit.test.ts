import { approvedCards } from "./kit-contract.ts";
import { describe, expect, test } from "bun:test";
import path from "node:path";
import { runKitEval } from "../src/eval/kit-eval.ts";

const rootDir = path.resolve(import.meta.dir, "..");

describe("devnorm micro-card eval suite", () => {
  test("all approved scenarios pass routing, rule and card coverage with size diagnostics", () => {
    const report = runKitEval(rootDir);
    expect(report.errors).toEqual([]);
    for (const sc of report.scenarios) {
      expect(sc.failures).toEqual([]);
      expect(sc.ok).toBe(true);
    }
    expect(report.ok).toBe(true);
    expect(report.scenarios.map((s) => s.id).sort()).toEqual([
      "core-auth-prior-review",
      "formal-protocol-verification",
      "lost-receipt-unknown-retry",
      "parser-direct-implement",
      "repeated-regression-escalation",
      "repo-wide-api-migration",
      "simple-localized-bugfix",
    ]);
    expect(report.passedScenarios).toBe(report.scenarios.length);
    expect(
      [...new Set(report.scenarios.flatMap((s) => s.loadedCards))].sort(),
    ).toEqual(approvedCards);
    expect(report.cardCoverage.covered).toBe(approvedCards.length);
    expect(report.cardCoverage.uncovered).toEqual([]);
    expect(report.ruleCoverage.covered).toBe(8);
    expect(report.ruleCoverage.uncovered).toEqual([]);
    expect(report.tokenStats.maxTaskTokens).toBe(
      Math.max(...report.scenarios.map((s) => s.taskTokens)),
    );
    for (const sc of report.scenarios)
      expect(sc.tokenDelta).toBe(sc.taskTokens - sc.maxTaskTokens);
    expect(report.liveModelAB.status).toBe("not_run");
  });
});
