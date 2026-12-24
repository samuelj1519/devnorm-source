import { describe, expect, test } from "bun:test";
import path from "node:path";
import { getSpecIr } from "../src/spec/rules.ts";
import { SpecIrSchema } from "../src/spec/schema.ts";
import { evaluateRoute } from "../src/dn/route.ts";
import {
  evaluateTestGuard,
  scanTestMetrics,
  stripCommentsAndStrings,
} from "../src/guard/test-guard.ts";

/** Deterministic mulberry32 PRNG for reproducible property-based & differential tests. */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

const rootDir = path.resolve(import.meta.dir, "..");
const specIr = SpecIrSchema.parse(getSpecIr());

describe("Differential Testing: TS reference model ↔ runtime", () => {
  test("64/64 exhaustive differential parity between reference routeTable, theorem oracle, and evaluateRoute", () => {
    const bools = [false, true] as const;
    let checked = 0;

    for (const known of bools) {
      for (const reversible of bools) {
        for (const bounded of bools) {
          for (const contractChange of bools) {
            for (const coreProduct of bools) {
              for (const guaranteeChange of bools) {
                checked++;
                const oracleDirect =
                  known &&
                  reversible &&
                  bounded &&
                  !contractChange &&
                  !coreProduct &&
                  !guaranteeChange;
                const oracleRoute = oracleDirect ? "direct" : "formal";
                const oraclePrior =
                  !known || !reversible || coreProduct || guaranteeChange;

                const row = specIr.routeTable.find(
                  (r) =>
                    r.known === known &&
                    r.reversible === reversible &&
                    r.bounded === bounded &&
                    r.contractChange === contractChange &&
                    r.coreProduct === coreProduct &&
                    r.guaranteeChange === guaranteeChange,
                );
                expect(row).toBeDefined();
                expect(row!.route).toBe(oracleRoute);
                expect(row!.needsPriorReview).toBe(oraclePrior);

                const verdict = evaluateRoute({
                  task: "differential-route-check",
                  cwd: rootDir,
                  known,
                  reversible,
                  bounded,
                  contractChange,
                  coreProduct,
                  guaranteeChange,
                });

                expect(verdict.class).toBe(row!.route);
                expect(verdict.prior_review).toBe(row!.needsPriorReview);

                // v2 card routing invariants
                if (verdict.prior_review) {
                  expect(verdict.cards).toContain("verify-design");
                } else {
                  expect(verdict.cards).not.toContain("verify-design");
                }
                if (verdict.class === "formal") {
                  for (const required of [
                    "design",
                    "implement",
                    "review",
                    "deliver",
                  ]) {
                    expect(verdict.cards).toContain(required);
                  }
                } else {
                  expect(verdict.cards).not.toContain("review");
                  expect(verdict.cards).not.toContain("design");
                }
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(64);
  });
});

describe("Property-Based Testing: test-guard lexical stripper & scanner", () => {
  test("200 randomized TS/JS programs preserve line count, ignore decoys, and catch template/regex-adjacent assertions", () => {
    const rng = makeRng(987654321);

    const decoys = [
      "// expect(fake).toBe(1); test.skip('nope')",
      "/* expect(block1)\n   it.only('block2') */",
      'const s1 = "expect(inDouble) test.skip()";',
      "const s2 = 'expect(inSingle) xit()';",
      "const re1 = /'/g;",
      "const re2 = /expect\\(\\)\\/[a']+/i;",
      "const tpl = `expect(inTplText)\n test.skip()`;",
    ];
    const realAssertions = [
      "expect(a).toBe(1);",
      "assert(ok);",
      "assertEquals(x, y);",
      "const msg = `val=${expect(nested({ k: 1 })).toBeTruthy()}`;",
    ];
    const realSkips = [
      "test.skip('s', () => {});",
      "it.only('o', () => {});",
      "xit('x', () => {});",
    ];

    for (let i = 0; i < 200; i++) {
      const lines: string[] = [];
      let expectedAssertions = 0;
      let expectedSkips = 0;
      const realAssertionIndices: number[] = [];

      const count = 4 + Math.floor(rng() * 12);
      for (let j = 0; j < count; j++) {
        const kind = rng();
        if (kind < 0.5) {
          lines.push(pick(rng, decoys));
        } else if (kind < 0.85) {
          realAssertionIndices.push(lines.length);
          lines.push(pick(rng, realAssertions));
          expectedAssertions++;
        } else {
          lines.push(pick(rng, realSkips));
          expectedSkips++;
        }
      }

      const src = lines.join("\n");
      const stripped = stripCommentsAndStrings(src, ".ts");

      expect(stripped.split("\n").length).toBe(src.split("\n").length);

      const metrics = scanTestMetrics(src, "tests/generated.test.ts");
      expect(metrics.assertions).toBe(expectedAssertions);
      expect(metrics.skips).toBe(expectedSkips);

      if (realAssertionIndices.length > 0) {
        const dropIdx = pick(rng, realAssertionIndices);
        const mutated = lines.filter((_, idx) => idx !== dropIdx).join("\n");
        const res = evaluateTestGuard(
          [
            {
              file: "tests/generated.test.ts",
              status: "M",
              before: src,
              after: mutated,
              diffSha256: "0".repeat(64),
            },
          ],
          new Map(),
        );
        expect(
          res.violations.some((v) => v.rule === "assertion-decrease"),
        ).toBe(true);
      }
    }
  });

  test("60 randomized Python & Rust programs preserve line count and detect skips accurately", () => {
    const rng = makeRng(135792468);

    for (let i = 0; i < 30; i++) {
      const pyLines = [
        "# assert False  pytest.mark.skip",
        'doc = """\nassert fake\n@pytest.mark.skip\n"""',
      ];
      let expAssertions = 0;
      let expSkips = 0;
      for (let j = 0; j < 6; j++) {
        if (rng() < 0.5) {
          pyLines.push("assert x == 1");
          expAssertions++;
        } else {
          pyLines.push("@pytest.mark.skip");
          expSkips++;
        }
      }
      const pySrc = pyLines.join("\n");
      expect(stripCommentsAndStrings(pySrc, ".py").split("\n").length).toBe(
        pySrc.split("\n").length,
      );
      const m = scanTestMetrics(pySrc, "tests/test_sample.py");
      expect(m.assertions).toBe(expAssertions);
      expect(m.skips).toBe(expSkips);
    }

    for (let i = 0; i < 30; i++) {
      const rsLines = [
        "fn borrow<'a>(s: &'a str) -> &'a str { s }",
        "// #[ignore] assert_eq!(1, 2);",
      ];
      let expAssertions = 0;
      let expSkips = 0;
      for (let j = 0; j < 6; j++) {
        if (rng() < 0.5) {
          rsLines.push("assert_eq!(a, b);");
          expAssertions++;
        } else {
          rsLines.push("#[ignore]");
          expSkips++;
        }
      }
      const rsSrc = rsLines.join("\n");
      expect(stripCommentsAndStrings(rsSrc, ".rs").split("\n").length).toBe(
        rsSrc.split("\n").length,
      );
      const m = scanTestMetrics(rsSrc, "src/lib_test.rs");
      expect(m.assertions).toBe(expAssertions);
      expect(m.skips).toBe(expSkips);
    }
  });
});
