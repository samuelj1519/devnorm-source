# First-implementation evidence

These historical pilots informed the [evaluation method](../../docs/architecture/design-decisions-and-first-implementation.md). They used isolated tasks and earlier development builds. They are neither a test report for the current checkout nor a guarantee about a particular model.

## Can the check catch an incomplete fix?

An independent evaluator prepared three unfamiliar tasks, initial code, documentation and hidden checks. Each task ran once per group in a separate session. For the new feature and larger change, the trial placed the same short manual beside the request. Both groups could find it. The small fix used the same instructions in both groups.

The existing quick checks accepted all deliberately flawed fixes. Independent checks rejected them and accepted all three reference implementations. Every table entry counts checks passed out of the checks for that task.

| Task | Initial code | Deliberately incomplete fixes | Baseline observed | Trial observed |
| --- | ---: | ---: | ---: | ---: |
| Queue by actual station handoff | 1/9 | 2/9 | 9/9 | 9/9 |
| Restore single-step and continuous playback | 2/31 | 10/31 and 21/31 | 31/31 | 31/31 |
| Collapse runs of three or more shelf labels | 8/16 | 12/16 | 16/16 | 16/16 |

File events and 120 ms polling found one changed snapshot per task and group. Each matched its final file. Shorter intermediate states could have escaped observation. The first implementation therefore remains unknown for all six runs. The three tasks are the independent units. Adding up their assertions would exaggerate the sample size.

**Decision.** Keep the existing small-change path. Place important project facts near the decision when useful and retain checks known to distinguish incomplete fixes. These observations give no reliable estimate of first-pass quality, total cost or the effect of universally longer prompts.

## Do examples of historical use improve the first choice?

Three paired tasks exposed earlier call sites directly in one group's routing output. Both groups had access to the same files. Two tasks were unfamiliar and one replayed a known compatibility issue. The earliest observed compilable versions passed the predefined checks on 3/3 baseline tasks and 2/3 trial tasks. Both groups passed 3/3 at first execution and submission.

In the field-selector case, a trial implementation preserved the meaning of all seven historical queries. The baseline preserved one. The trial initially mishandled an escape character and the author corrected it before running the implementation. At submission, both passed all 676 same-version cases. Sending 16 newly encoded values to an old parser still caused six silent misreadings in the baseline and four in the trial. Neither design established general compatibility.

**Decision.** Keep the replay in `evals/first/usage/`. The product does not collect prior calls to enrich normal routing. A sample can expose a trade-off, but a project owner still has to decide which interactions between versions are supported.

## Can the project check expose a missing review?

A controlled mutation suppressed the association created when a draft was linked to a task at review opening. A focused check reproduced an invalid approval. The affected quick check initially passed both the correct and mutated versions. A new case in `tests/task-delivery.test.ts` distinguished them without adding a full recovery suite to the selected files.

Replay from the source root with the pinned Bun version.

```sh
bun test ./tests/task-delivery.test.ts -t 'linking the prior reviewer'
bun test ./tests/first-replay.test.ts ./tests/eval-first.test.ts ./tests/observed-usage.test.ts
```

The control draft belongs to an unrelated branch. Once linked, its author can no longer approve the design. Approval by a new independent reviewer restores the valid path. This checks one missing association. It leaves other authorship and attribution questions to their own tests and review.

## Can a shorter handoff preserve the evidence?

Two synthetic ledgers, 15 states per ledger, two builds and two output modes produced 120 JSON observations. Compare the next action, plan applicability, approvals, failures, missing evidence, candidate, budget, outstanding operation and result layers before comparing bytes.

| State in a ledger containing an empty pending finding | Full bytes | Earlier brief bytes | Revised brief bytes |
| --- | ---: | ---: | ---: |
| Eight long findings with direct resolution evidence | 20,125 | 18,815 | 7,506 |
| A separate unresolved operation | 20,194 | 18,884 | 7,575 |
| Conflicting decisions on the current candidate | 20,114 | 19,213 | 19,624 |
| Changed plan | 20,116 | 18,780 | 19,191 |

The larger brief retained an empty pending record previously omitted. Restoring full text when evidence conflicts can be a useful increase. These are UTF-8 output sizes including the newline. No handoff speed or model cost follows from them.

Later review found that inherited evidence could outlive a changed signature, the reviewer becoming an author, or a removed file returning with a new name or mode. Regression coverage now includes related tasks, late associations, handoffs, staging before commit, worktree changes and missing event order. Recheck independent evidence when the tool cannot establish provenance. See `tests/task-resume.test.ts`, `tests/task-delivery.test.ts` and the [delivery design](../../docs/architecture/design-and-verification.md).

For scoring examples use `evals/first/README.md`. For paired decision tasks and the limits of the design-card trials, see [decision evidence](goal-continuity.md).
