# Verification and runner notes

These are checks for maintainers changing the test runner, skill entry point or handoff behavior. The measurements below come from earlier isolated comparisons. Run the checks again for the exact candidate. Historical results cannot approve a new tree.

## Check test discovery before measuring speed

The test entry point in `scripts/kit/test.ts` sends arguments and nonstandard layouts to native Bun discovery. For the normal top-level `tests/*.test.ts` layout, `src/kit/verification-runner.ts` assigns files to groups. With sufficient concurrency it can split two reviewed suites using disjoint filters on full test title length. Bun's title filter can silently omit unnamed tests. A changed suite therefore runs without a filter until maintainers verify the new file and update its recorded digest.

From the source root, start with the scheduler and pre-push regressions.

```sh
bun test ./tests/verification-runner.test.ts
bun test ./tests/workflow-properties.test.ts -t pre-push
```

Before changing the reviewed suite list or digest, compare the unfiltered and scheduled runs on the same tree, runtime and dependencies. Retain the first failure and its diagnostic. Use separate clean copies if the fixture requires them.

```sh
bun --no-install test ./tests/
DEVNORM_TEST_JOBS=1 bun run test
bun run test
```

- Compare the multiset of file paths and full test names, including repeated names. Confirm every case executes exactly as often as in the unfiltered run. A matching total can hide an omission and a duplicate.
- Check that all titles in a filterable suite are stable and nonempty, and that tests do not depend on shared mutable state or execution order. Change one suite in isolation and confirm only that suite loses its split.
- Exercise worker limits from 1 through 12, extra test suffixes, a nested suite and explicit arguments. Inject a known failure into disposable copies and check the step, case, exit status and diagnostic.
- If any test disappears, pause delivery. Replay with native Bun and restore whole-file execution until independent verification establishes equivalence.

On one 16-core machine with Bun 1.3.11, an earlier three-group run passed 323 cases in 272.27 seconds with 593.33 CPU seconds. A later twelve-group run passed those cases once each plus six new cases in 93.85 seconds with 668.53 CPU seconds. Both runs covered 44 files. The comparison used different revisions and uncontrolled background load. A separate earlier run ended with a process trap and another failed while reading a subprocess result. The shorter successful wait came with higher CPU use. Adjust concurrency to local limits.

## Verify the compiled entry point

Build an isolated preview and pass the actual bundled CLI to the independent routing check.

```sh
KIT=$(mktemp -d)
bun run build --dirty --out "$KIT"
SKILL="$KIT/skills/devnorm"
"$SKILL/bin/dn" capabilities --json --expect "$SKILL/capabilities.json"
bun --no-install scripts/eval/route-matrix.ts "$SKILL/bin/dn"
```

The matrix treats each of six facts as true, false or omitted. It independently considers all complete assignments compatible with the supplied input. Among the 729 combinations, the reference counts are 1 direct, 5 formal without prior review, 585 requiring prior review and 138 needing additional facts. This covers the six-fact classifier. Exercise regressions, explicit read-only limits, production flags and repair attempts separately.

Use `bun run eval:kit --summary` to inspect scenario coverage and text estimates. Then check a new checkout, a changed plan, an invalid capability manifest and a missing operation receipt. For handoff, inspect the task ID, revision, plan status, applicability of the approval, open operations and next action. A command can return a successful historical lookup while the plan has changed.

## Check the outcome beyond the exit code

| Situation | Independent observation |
| --- | --- |
| A batch targets two branches and one deletes a protected test | Both refs stay unchanged. No project full-check command starts. |
| A full check fails or review eligibility changes while it runs | The failure blocks the write. Check the command log and actual refs after the attempt. |
| A preview cannot archive the source | Preserve the original failure stage, command and exit. Confirm no send and no execution claim. |
| The product endpoint rejects a release after source success | Verify all three source refs and the unchanged product refs. Resume only the original operation after readback. |
| A health command prints a report | Check that required checks were configured, executed and successful. A report can be emitted for missing or failed checks. |
| A host claims a document was loaded or an edit was blocked | Seek the actual read or enforcement result. A final file alone cannot establish either event. |

See the [99 regression cases](repair-properties.tsv) for the test paths and search terms behind these checks.

## What small agent trials showed

An isolated entry-point comparison used eight pairs of agent sessions across focus navigation and task resumption. All 16 produced the expected functional result. Under the trial's process criteria, 14 passed. One session exceeded the permitted scope and another skipped capability verification and routing. An explicit example improved first-attempt routing from zero to four of four on the focus task. Elapsed time increased for that group. A reminder about scope changed halfway through the trial, limiting comparisons across pairs.

A different 16-session comparison tested entry guidance, stage selection, shorter replies and a combined variant. Both lost-receipt sessions checked the original operation once without resending but lacked evidence of the required incident guidance. Shorter individual replies could prompt more lookups. These small samples support retaining complete output by default and making brief output optional. They do not establish a general speedup, automatic skill discovery or billing savings.

The local evaluation tools separate task setup, command traces and independent observations. Inspect `scripts/eval/pilot.ts`, `record.ts`, `trace.ts` and `assess.ts` with `tests/context-pilot.test.ts`, `tests/eval-trace.test.ts` and `tests/eval-sandbox.test.ts`. A missing browser probe leaves a check unrun. An invalid observation leaves it unknown. A command mentioned in prose, hidden inside a failed pipeline or followed by an unrelated successful command needs its own evidence.

For a live comparison, establish authorization, budget, isolation and independent outcome checks before starting any sessions. Keep raw project material and traces private. Offline replay tests the scorer, while a live session tests behavior in one host configuration. See [first implementation](first-implementation.md) and [decision quality](goal-continuity.md) for the limits of each measure.
