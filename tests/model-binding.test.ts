import { expect, test } from "bun:test";
import { getSpecIr } from "../src/spec/rules.ts";
import { classifyTlcResult } from "../src/spec/sync.ts";

const spec = getSpecIr();

test("formal target writes share obligations while task commits keep the staged quick check", () => {
  for (const op of ["commitTarget", "pushTarget", "merge", "publish"]) {
    const gate = spec.gates.find((g) => g.op === op);
    expect(gate?.needsTrustedFull).toBe(true);
    expect(gate?.requires).toEqual(
      expect.arrayContaining([
        "authorized",
        "priorReviewIfRequired",
        "independentReviewIfFormal",
        "trustedFull(base,candidate)",
        "testGuard",
      ]),
    );
  }
  expect(spec.gates.find((g) => g.op === "commitTask")?.requires).toEqual([
    "authorized",
    "stagedQuickCheck",
    "testGuard",
  ]);
});

test("each ReleaseRefs mutation must violate its own declared invariant", () => {
  const protocol = spec.protocols.find((p) => p.id === "ReleaseRefs")!;
  const mappings = protocol.mutationInvariants!;
  expect(Object.keys(mappings).sort()).toEqual(
    [...protocol.mutatedGuards].sort(),
  );
  for (const expectedInvariant of Object.values(mappings)) {
    expect(protocol.invariants).toContain(expectedInvariant);
    const classify = (status: number, stdout: string) =>
      classifyTlcResult({
        status,
        signal: null,
        stdout,
        stderr: "",
        mode: "mutation",
        expectedInvariant,
        invariants: protocol.invariants,
        properties: protocol.properties,
      });
    const wrong = protocol.invariants.find(
      (name) => name !== expectedInvariant,
    )!;
    expect(classify(12, `Invariant ${expectedInvariant} is violated.`).ok).toBe(
      true,
    );
    expect(classify(12, `Invariant ${wrong} is violated.`).ok).toBe(false);
    expect(classify(13, "Temporal properties were violated.").ok).toBe(false);
  }
});
