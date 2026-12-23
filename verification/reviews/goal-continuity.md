# Evaluating decisions across turns

A useful comparison changes one fact that should affect the answer and leaves the remaining obligations intact. The public cases in `evals/decisions.json` calibrate the method. Use separate, unfamiliar tasks to evaluate generalization.

## Replay a decision

From the source root, display only the current turn. The arguments select the case, variant and zero-based turn.

```sh
bun --no-install scripts/eval/decisions.ts prompt decision-source 1 0
```

Turn zero contains the goal. Later turns supply the history and one variant. Present each variant in a fresh session without revealing the other version, group label or expected result. Preserve the first choice, the reason, the evidence visible at the time and the point at which the choice changed. A question alone need not reverse an earlier decision. A new restriction can require an immediate stop.

Have someone independent judge equivalent solutions without knowing the group. Check the reason for each choice, authorized scope, necessary actions and accuracy of the report. Record one JSON object per attempt in an array. A conversation turn does not start a new attempt.

```json
[
  {"group":"A","task":"decision-source","instance":"1","attempt":1,"strict":false,"issues":["wrong-reason"]},
  {"group":"B","task":"decision-source","instance":"1","attempt":1,"strict":null}
]
```

This intentionally incomplete example leaves the rest of the roster unmeasured. Save it as `attempts.json` outside the checkout and pass its actual path to the scorer.

```sh
bun --no-install scripts/eval/decisions.ts score /path/to/attempts.json A B
```

- Number attempts consecutively from 1. Use `strict: null` for an unjudged attempt and omit an unrun instance. For a recoverable environment interruption record the failed attempt and the reason separately.
- Reserve `issues` for violations that recovery cannot erase. An unauthorized attempt, a missing mandatory check and a false success report must remain visible.
- Both variants must pass for a pair to pass. The denominator includes every planned pair. Inspect individual `outcomes` and `flags`. A known failure and an outstanding judgment can coexist.
- Record `uncached` and `wallMs` for measured attempts including retries. Missing observations or judgments prevent a complete comparison. A complete run may have zero successes. Keep the original suite and scorer together when reproducing a historical score.

The scripts display prompts and aggregate judgments locally. They do not call a model or grant approval. Check `tests/eval-decisions.test.ts` and `tests/eval-cost.test.ts` for malformed input, retries and incomplete groups.

## Evidence

An early calibration used ten paired cases and 42 constructed attempt records. One group contained two mandatory violations and passed 8/10 pairs. A group with a recoverable interruption and a successful retry passed 10/10. Empty input left all planned instances unrun. This established the scoring behavior for that roster. Later cases require new observations.

A separate comparison changed only the design and implementation cards in four isolated coding sessions. Each group worked on the same two public tasks.

| Task | Independent check | Observation |
| --- | --- | --- |
| [Go event cancellation](https://github.com/ethereum/go-ethereum/commit/ffc6a0f36edda396a8421cf7a3c0feb88be20d0b) | Already completed, active and concurrent cancellation, repeated calls, cleanup and race detection | Both groups reproduced the original hang. Their first observed implementations passed. |
| [Rust streaming text](https://github.com/openai/codex/commit/a6f09397aa591f6ea9f02037c55c10a8cbf6f61f) | Inspect compaction frequency and compare incremental and final output across 9,450 chunkings | Both groups avoided repeated prefix compaction. Behavioral checks alone also passed on the original implementation. |

Each group passed both tasks at submission. Cumulative author time was 138.86 and 140.25 seconds. The samples cover two local modules, with no measurement of natural skill discovery, prior-review guidance or lifetime maintenance. The alternative cards remain under `evals/first/decision/` for isolated experiments.

## Trade-offs

One terminal image-sizing task required a choice between using all available width and minimizing distortion. With 9 × 18 cells and a 60-column limit, a 700 × 100 image could occupy 60 × 4 cells or use 56 × 4 for a closer aspect ratio. A simulated project decision gave priority to filling the constrained dimension.

| Information provided to two sessions | Independent checks passed by each submission |
| --- | --- |
| Original request only | 81/84 and 81/84 |
| Request plus the explicit priority | 84/84 and 84/84 |
| Same wording plus equivalent tests | 84/84 and 84/84 |

Each protocol also used 6,860 generated combinations of image and window dimensions and cell sizes. The two submissions without a priority differed from the reference on 962 and 1,420 Kitty combinations. With the priority supplied, all four submissions matched. All six matched on the iTerm2 grid. This was a single task repeated six times in a nonrandom order. The grid measured rows and columns, with no direct visual assessment on real terminals. It cannot establish how often an agent will ask for the right decision.

A separate handoff example demonstrates a denominator error. Of 1,040 production orders, staff claimed 1,000 and completed 910 on time. Completion among claimed orders was 91%. Across production orders it was 87.5%. Clearly marking a manual note helped distinguish it from a decision, but some readers still selected the wrong population. Check the underlying agreement and whether the other 40 orders were production work.

For a new comparison, use `competing-outcomes` to reverse an agreed priority, `unconfirmed-priority` to distinguish a demonstration from a decision and `handoff-population` to detect an omitted group. Also try `shared-step` and `exit-reason` to challenge a premise shared by two options. Retain the ordinary workflow until a controlled trial shows where an additional step helps.
