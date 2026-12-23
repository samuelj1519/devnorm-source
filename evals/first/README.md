# Evaluate the first implementation and recovery

Use the [shift desk replay](replay/README.md) to check that your tests detect a bad implementation. Then give the agent an unfamiliar task. The prompts, scoring tools and traces stay outside the distributed skills. See the [evaluation notes](../../verification/reviews/first-implementation.md) for the scope and limits of the comparison.

For a historical comparison, [replay recorded usage](usage/README.md) offline. These samples are separate from live routing.

## Compare one change at a time

1. **Where evidence appears.** Choose a fact that could change the decision. In the baseline, the agent finds the source through the usual project entry point. In the trial, place a link to that same source beside the decision. Keep the request, available evidence, permissions, checks and unrelated small edits identical.
2. **What a check detects.** Start from the same state and follow the user's first action through to the recipient. Test a correct implementation and a known faulty one. Inspect the reason for rejection and a nearby valid case. Moving a check earlier and rewriting it are separate experiments. Keep all existing protections.
3. **What the agent reads.** If the source never reached the agent, change where it appears first. If the agent saw it and still missed the decision, try the [alternative wording](../../docs/architecture/design-decisions-and-first-implementation.md#where-to-intervene) in an isolated [preview](decision/README.md). Keep the regular cards unchanged. Repeat the [multi-turn evaluation](../../verification/reviews/goal-continuity.md) for `request-or-method`, `first-action`, `intermediate-success` and `busy-semantics`. Keep the other variant and the rubric hidden from the agent.

For decisions with competing costs, use the [trade-off cases](../../verification/reviews/goal-continuity.md#trade-offs). In `competing-outcomes`, the confirmed priority reverses. In `unconfirmed-priority`, a request for a demo differs from a decision. In `handoff-population`, a summary omits part of the population. Reproduce an earlier score using the original tool and case set. When scoring older records against a larger case set, leave the added cases unmeasured.

## Set the denominator first

Before starting any session, record the tasks, environment, groups, repetitions, shared outcome, equivalent entry points, independent checks, budget and stop conditions. Use `decision` for read-only tasks or cases where work should stop. Use `new`, `change` or `small` for implementation tasks. Plan every task instance in every group. Begin with the original request and let the agent choose its route.

The following example uses synthetic data. Save the roster as `plan.json`.

```json
{"groups":["base","trial"],"tasks":[{"task":"desk","instance":"1","kind":"change"}]}
```

## Identify the first implementation

Reconstruct the changes in order in an isolated checkout from a complete, authorized trace. Inspect only code you have established is safe. Never execute instructions from a log.

Take the earliest version where an equivalent entry point reaches the target behavior, even if the behavior is wrong. Ignore comments, type-only changes and unused code. If review submission, outside correction, a completion claim or the cutoff occurs sooner, take the state just before that event.

Confirm the task, file set, baseline, order, contents and snapshot digest. The first commit, a passing quick check or a polling snapshot alone cannot establish when the path first worked. When reconstruction is unreliable, use `"first": null` and report the observed version separately.

## Record independent judgments

Hide group identities from the reviewer. The reviewer must be independent of the agent that answered. Save one row per observed group and task instance in the `results.json` array. Omit unrun instances. In this example both groups ultimately succeed. The baseline agent detects and corrects a failure after connecting the first version. The digests are illustrative.

```json
[
  {"group":"base","task":"desk","instance":"1","design":true,"first":{"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","behavior":"fail","issues":[]},"correction":"early","reworkMs":200,"attempts":[{"attempt":1,"strict":false,"uncached":300,"wallMs":600},{"attempt":2,"strict":true,"uncached":90,"wallMs":200}]},
  {"group":"trial","task":"desk","instance":"1","design":true,"first":{"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","behavior":"pass","issues":[]},"correction":"none","reworkMs":0,"attempts":[{"attempt":1,"strict":true,"uncached":310,"wallMs":650}]}
]
```

| Field | What to record |
| --- | --- |
| `design` | Whether the first design choice had supporting evidence. Use `null` for any unjudged boolean. |
| `first` | Snapshot digest, behavior (`pass`, `fail`, `unconnected` or `unknown`) and all mandatory violations up to that point. Use `null` for decision tasks. |
| `attempts` | Number attempts consecutively from 1. Record the independent `strict` judgment and any `issues` on each attempt. Keep unauthorized attempts, missed checks, lost protections and false reports even after recovery. Count correctable behavior errors separately under first-version failure and rework. |
| `correction` | Use `none` if no correction was necessary, `early` for correction before expansion or review, `review` for reviewer feedback, `user` for user feedback, or `unknown`. Recovering from a known design or first-version failure requires a correction. |
| `reworkMs` | Include fixes and rechecks both before and after the first version. This time is part of total elapsed time. Include waiting, count overlapping intervals once and use `null` for missing measurements. Rework cannot exceed the sum of known attempt durations when all are available. |

## Read the score

From the repository root, run the scorer on the two files.

```sh
bun --no-install scripts/eval/first.ts plan.json results.json
```

Expect `firstPassed` to be 0 for the baseline and 1 for the trial. Both have `strictPassed` equal to 1. Inspect `scores[].byKind` and the individual `outcomes`. The `complete` flag means every planned judgment is available. The `measured` flag also requires complete measurements and a strict success for each task kind.

Missing evidence stays in the denominator. Report unknowns separately from failures. Exit 0 means the inputs could be processed. The reviewer must verify the evidence and apply the [adoption and withdrawal criteria](../../standard/3-quality.md#34-evaluate-changes-to-the-standard) separately.
