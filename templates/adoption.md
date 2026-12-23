# Adopt DevNorm in an existing project

Start with a read-only assessment. Stop there if you only need to understand the current setup. Installing skills, registering a project, changing hooks and running project commands each require appropriate authority.

[Project instructions](#1-project-instructions) · [Register the project](#2-register-the-project) · [Try a task](#3-try-a-task) · [Verify adoption](#4-verify-adoption)

## Start with a read-only check

Follow the [installation guide](https://github.com/samuelj1519/devnorm#readme) to obtain a trusted build. Set `SKILL` to the absolute path of its main skill directory. In your target repository, run the following checks.

```sh
"$SKILL/bin/dn" --version
"$SKILL/bin/dn" capabilities --json --expect "$SKILL/capabilities.json"
```

Confirm the expected version, exit code 0 and `ok=true`. On failure, stop writes, keep the original ledger and restore the complete trusted build. Before using the short command, verify that `dn` resolves to the checked program.

```sh
export PATH="$SKILL/bin:$PATH"
command -v dn
```

Run `dn audit --format md` and inspect integration targets, existing checks and Git hooks. This static audit leaves project commands idle. Missing configuration and `not_run` probe results are expected in a new project. Confirm adoption scope with the project owner and substitute your own IDs, paths, commands and branches below.

## 1. Project instructions

Integrate the relevant lines into the instructions the host reads before its first decision, such as `AGENTS.md`. Keep them to one page. Link existing agreements and leave dependency versions, script arguments and static rules in configuration.

```markdown
This project uses DevNorm <version>. See <path or link to the standard>.

- Start with the user's goal and confirmed trade-offs. Preserve unchanged commitments. Reduce obstacles and repeated work across the user path. Verify key assumptions against actual outcomes. Refer consequential value judgments to the decision maker.
- For <product stage, maintenance horizon and risk owner>, prioritize <specific outcome>. See <agreement or approved sample> for unacceptable outcomes and who decides.
- For <common task>, see <recommended entry point, authoritative rules and replayable check>. See <location> for dependency boundaries. Use dynamic ports and separate output directories across worktrees.
- Use registered commands for <explicit fix>, <quick check> and <full check>. All checks must run offline without prompts.
- Check existing authority separately for dependency and lockfile edits, public contract changes, relaxed checks, commits, integration, tags, pushes, installation, release and destructive operations.
- When an external result is unknown, read the trusted skill's `cards/incident.md` even on read-only handoff. Query by original operation ID. Do not resend while uncertain. After a rejected push check the original receipt and both sets of refs.
- Before editing run the trusted `dn capabilities --json --expect <skill>/capabilities.json`. Stop writes on failure and restore the trusted package. With project read access, use the same binary for `dn handoff --task <ID>` to check the plan, approvals and allowed actions. For new work supply `dn route --task "<summary>"` and factual risk flags.
- Register a stable ID and plan for formal work. When prior review applies, wait for a non-author to verify the plan, architecture, applicable models and tests before coding. See <directory> for architecture decisions. Report checks that did not run as `not_run` and gaps as `uncovered`.
```

### Test instructions with an actual request

Invoke `devnorm-adopt` explicitly. Give a newcomer a real request. Starting from the original state, can they find examples that affect decisions, act independently and check what the recipient received? Fix the most misleading step first. Stop once that path works. Add a short task index only for scattered features that people repeatedly struggle to find.

<details>
<summary>Choose examples that preserve the starting state</summary>

Two orders have identical content. The night order arrived and the day order is queued. On a new device, use `openDesk` to resume directly. From the same initial state, repeat after viewing progress. Check attempts and receipts by original ID. Both paths should attempt only the day order, exactly once. Checking the inbox alone misses intercepted retries. Opening the status page first can hide a failure to resume directly. Replay the simulation in the source repository with `bun test ./tests/first-replay.test.ts`.

For a new feature without precedents, combine allowed actions on one order. If one client stops delivery and another resumes from a stale page, who knows whether sending is still allowed? Check whether the service can decide directly.

An approved example can also document a trade-off. In a terminal with 9×18 pixel cells, 60 columns and 30 rows, a team chooses to display a 700×100 pixel image at 60 columns by 4 rows. It favors full width even though 56 columns by 4 rows preserves proportions more closely. Other terminals keep their existing behavior.

</details>

If evidence is scarce and reversal difficult, test the deciding difference within scope. Keep choices needing human judgment in the [task record](task.md). Implementation details alone cannot establish accepted tolerances. When only real use can settle a choice, first check existing jobs and receipts. Schedule a [follow-up](../standard/3-quality.md#31-project-health-checks) if needed. Adoption does not enable observation automatically.

Keep approved compatibility examples and their tests in the project. Routing does not load historical call samples or edit project files.

## 2. Register the project

**Registration writes configuration or local state and may install hooks or migrate the ledger.** Version 7 ledgers support read-only task and health queries. Before the first version 8 write, stop old writers and hooks, close connections, back up the ledger and rehearse on a copy. Wait for exclusive access.

This example assumes a local `main` branch and permission to register, install Git hooks and run `bun test` offline in an isolated tree without `.git`. To change selected settings on an existing project, use `--update-config`. Add `--no-hooks` to retain self-managed hooks while registering. If required hooks are missing, a report must declare the gap and cannot pass. Command options split on whitespace. Put pipelines or multiple steps into a project script.

```sh
dn init --project-id demo --state-dir "$HOME/.local/state/devnorm/demo" \
  --target-branch main --quick "bun test" --full "bun test"
```

### Check the result

1. Inspect `ok`, `configAction`, `ledger`, `installedHooks`, `skippedHooks` and `hooksInstalled`. Failed setup can still write configuration, the ledger or individual hooks. Inspect them before retrying.
2. Run `dn audit` and inspect `commitCmd`, `quickCmd` and `fullCmd` under `config`. Confirm authority for every command, dependency and side effect before running `dn audit --probe`. Commands come from working tree configuration. They execute in a copy of HEAD and can still write outside it.
3. Require `probe.status=passed`. Inspect `probe.results`, `blockers` and `uncovered` even on exit 0. Confirm that local contributors and hooks locate the same ledger. Review and land approved configuration on the target baseline before registering formal work.

<details>
<summary>Configuration, hooks and ledger recovery</summary>

- **Project settings.** Inspect `quickCmd`, `fullCmd` and `targetBranches` in `.devnorm/config.json`. Set `--commit` for a read-only commit check. It defaults to the quick check. Use `--fix` for explicit repair, `--role-review deep` or other role flags for tiers, and `allowFile` for exceptions.
- **Local state.** Choose a stable project ID and separate durable directory outside the checkout. Keep machine-specific absolute paths out of version control. Confirm commands and hooks find the registered ledger. Unregistered repositories use temporary state that says nothing about unfinished work in other clones.
- **Recovery.** Preserve the original ledger, backup and pending operation IDs. On `existing-ledger`, register the original directory with `--state-dir`. After upgrading, verify prior failures, approvals, usage and reservations. Stop on identity conflict, missing ledger or failed migration. Locate the original and restore its trusted association. Never use an empty ledger to proceed or overwrite new writes with an old backup.
- **Hooks.** With existing configuration `dn init` can install hooks. Inspect the executable `pre-commit` and `pre-push` files under `git rev-parse --git-path hooks` and trigger both. Use `--force-hooks` only with explicit permission to replace self-managed hooks. Install and verify Claude Code, Cursor or other host hooks separately. Distinguish Git and host coverage gaps.

</details>

## 3. Try a task

### Direct change

For a known, bounded, reversible fix that preserves contracts, core journeys and key guarantees, query the route.

```sh
dn route --task "Correct a typo in the checkout message" --direct --brief
```

Verify the outcome independently. When authorized to commit, stage the relevant files and run `dn gate commit`. Require `ok=true`, `guard.verdict=pass` and `checkStatus=passed`. Check coverage gaps with the native runner and independently verify exceptions against approved diffs. For standalone diagnosis use `dn guard tests`. If the installed tool lacks a combined gate, run the standalone guard first. Direct target updates still require full verification.

### Formal change

This example takes a checkout change through a fast-forward to local `main`. Verify the target and baseline with `git rev-parse --verify 'refs/heads/main^{commit}'`. Use actual task IDs, session identities and the same ledger. Confirm authority for each write.

1. **Author A** prepares `plan.md` on a task branch. Include the user's goal, design, critical behaviors, independent expectations and recovery. Add `--remote origin` at registration if pushing is in scope. To query a route without registration, omit the task ID and registration inputs. Replace `--core-product` with actual risk flags. Supply any missing facts about effects, reversibility, boundaries, contracts, core journeys and guarantees.

   ```sh
   dn route --task "Retry checkout after a timeout" --core-product \
     --task-id T1 --plan-file plan.md --target-ref refs/heads/main
   ```

   Require `taskRoutePersisted=true` and matching task ID, revision and plan digest. Inspect `prior_review`. On incomplete receipt or handoff, check `dn handoff --task T1 --format json` and continue an existing matching registration.

2. **Non-author D** verifies the exact version against the [prior review criteria](../standard/2-workflow.md#23-design-review-and-modeling). Use `PASS` only if all criteria pass. Record `FAIL` otherwise. If the plan moves or changes, register and review it again under the same task.

   ```sh
   dn review prior --task T1 --author A --reviewer D --plan-file plan.md --verdict PASS
   ```

3. **Author A** implements and verifies the change. Include the approved plan and implementation in the candidate. Stage changes and check `dn gate commit` as above. After an authorized commit on the task branch, capture the baseline and pin the candidate.

   ```sh
   BASE_SHA=$(git rev-parse main)
   dn candidate pin --author A --task T1
   ```

   Check the returned task and SHAs. Give `candidateId` and `BASE_SHA` to the lead reviewer.

4. **Independent reviewer C** sets `CID` to that candidate ID and `BASE_SHA` to the supplied baseline, then opens the review.

   ```sh
   dn review open --candidate "$CID" --reviewer C --base "$BASE_SHA"
   ```

   Set `RID` to the returned `reviewId`. Follow [independent review](../standard/2-workflow.md#25-independent-review) in a clean copy. Sign a pass only after all required evidence is present and checks pass.

   ```sh
   dn review sign --review "$RID" --reviewer C --verdict PASS
   ```

   Use `FAIL` for mandatory failures, `PENDING` for missing evidence and `--gaps` to list gaps. Pin and review each successor. Link original issues with `--resolutions '{"rev-xxxx":["evidence for each issue"]}'`. If the candidate retains code or assertions written by C, run `dn review handoff --review "$RID"` and appoint another independent reviewer.

5. **The integrator** receives `CID` and `BASE_SHA`, verifies that the task branch's `HEAD` is the reviewed candidate and runs `dn gate integrate --base "$BASE_SHA" --task T1`. Obtain fresh evidence if the baseline or candidate moves. After authorized integration, confirm the local target.

   ```sh
   dn review reconcile --task T1 --candidate "$CID" --base "$BASE_SHA" \
     --target-ref refs/heads/main --landed "$(git rev-parse main)"
   ```

   Remote delivery also requires [readback](../standard/5-delivery.md#53-push-and-release) after the write. Reconcile separately with `--remote origin` and the actual remote commit.

6. **Close the task.** Supply a JSON report with the exact `headSha`, a `verified` array of `check` names and `exit` codes, and `gaps`, `unrun` and `uncovered` arrays. Run `dn report check --task T1 --base "$BASE_SHA" --file report.json --require-pass`. Require `deliveryVerdict=pass`. Without `--require-pass` a valid pending report can exit 0. A successful signature command confirms that a verdict was recorded. If authorized, export a handoff with `dn handoff --task T1 --format md`. Verify permission and content before sharing it.

For the optional `--plan-set` mapping, reference required checks in the same stage and target from `behaviors`. See the [manifest example](../kit/docs/workflow.md#use-a-multi-file-plan-and-require-specific-checks). After routing, read `currentCards` first and retain later and specialist duties. Use `--brief` for handoff and the complete records for review.

## 4. Verify adoption

Record the decision maker, environment, primary branch, actual push URL and periodic health checks that inform decisions. Record existing static violations and add characterization tests before editing untested modules. Review [admission criteria](../standard/3-quality.md#32-prevent-repeat-findings) before approval to retire or reduce existing checks. Mixed teams enforce trusted full checks, `dn guard tests --base <target>` and independent approval in remote CI and branch protection.

To test host loading, try a real request in a fresh session on an isolated repository. Avoid hints about skill names or file locations. Observe whether the agent finds project trade-offs and interfaces before its first decision. Test explicit invocation separately. Record automatic loading as unknown if you cannot observe it.

In an isolated repository, verify that a simple task passes, a weakened assertion is blocked, and a formal task stops on missing evidence and passes once complete. Trigger the actual hooks on initial and later pushes. Compare test discovery with the real runner. Report uncovered languages, paths and dynamic behavior.

<details>
<summary>Dispatch to multiple targets and reuse full checks</summary>

**Targeted dispatch.** Give each target a stable ID within the project. Use the same task and `--target linux` for grants, checks, reservations and settlement. Run `dn budget reserve --task T1 --cause build --target linux --op O1` before dispatch. Proceed only with `reserved=true`. Each cause and target pair counts once against shared task limits. Extra budget grants no authority. Older untargeted records retain their original scope. Do not mix identities for the same cause. If results are unknown, preserve the reservation and query the original operation ID.

**Optional reuse.** Run full checks afresh by default. Set `reuseFull: true` on the approved target baseline only when a trusted executor isolates project writes, pins the image and all external inputs, and checks depend solely on file contents, modes and the fixed environment. Require regular executables with absolute paths and a registered external ledger. Checks depending on mounts, symlinks, time, randomness or the network are ineligible.

The executor fixes `DEVNORM_SEALED_RUNTIME_SHA256` outside the repository and disables project environment file loading. After successful integration checks, store `fullCheck.digest` in a controlled location. The executor injects it as `DEVNORM_TRUSTED_FULL_SHA256` only for matching fast-forward reconciliation. Both values are lowercase SHA-256. Never derive trusted digests from the repository under review or local attestations. Missing attestations and changed inputs trigger fresh checks. Failures still block delivery. Inspect `fullCheck` and the push's `fullChecks`. Checks skipped after a rejected preflight cannot count as passed. Pushing to an integration target still requires actual full checks. Recheck authority, review and target readback every time.

</details>

| Exception and exact diff | Risk and substitute protection | Approval, expiry and reversal | Verification |
| --- | --- | --- | --- |
| `<none or details>` | `<replacement>` | `<decision maker and date>` | `<command and exit code>` |
