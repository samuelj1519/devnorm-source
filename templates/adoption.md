# Adopt DevNorm in an existing project

Use this template for software projects. Start with a read-only assessment. Stop there if you only need to understand the current setup. Installing skills, registering a project, changing hooks and running project commands each require appropriate authority.

[Project instructions](#1-project-instructions) · [Register the project](#2-register-the-project) · [Try a task](#3-try-a-task) · [Verify adoption](#4-verify-adoption)

## Start with a read-only check

Follow the [installation guide](https://github.com/samuelj1519/devnorm#readme) to obtain a trusted build. Set `SKILL` to the absolute path of its main skill directory. In your target repository, run the following checks.

```sh
"$SKILL/bin/dn" --version
"$SKILL/bin/dn" capabilities --json --expect "$SKILL/capabilities.json"
```

Confirm the expected version, exit code 0 and `ok=true`. On failure, stop writes. Preserve project records and operation receipts while restoring the complete trusted build. Before using the short command, verify that `dn` resolves to the checked program.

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
- Verify `dn capabilities --json --expect <skill>/capabilities.json` on installation or upgrade. Stop writes on failure and restore the trusted package. On handoff check the original project record, plan, approvals and allowed actions.
- For mixed requests, route each software write separately with `dn route --task "<write>"` and factual risk flags. Preserve whole-task risks, restrictions and safeguards. A missing card grants no permission. Keep genuinely read-only work read-only.
- Register a stable ID and plan in the project record for formal work. When prior review applies, wait for a fresh non-author session to verify the plan, architecture, applicable models and tests before coding. See <directory> for architecture decisions. Report checks that did not run as `not_run` and gaps as `uncovered`.
```

### Test instructions with an actual request

Invoke `devnorm-adopt` explicitly. Give a newcomer a real request. Starting from the original state, can they find examples that affect decisions, act independently and check what the recipient received? Fix the most misleading step first. Stop once that path works. Add a short task index only for scattered features that people repeatedly struggle to find.

<details>
<summary>Choose examples that preserve the starting state</summary>

Two orders have identical content. The night order arrived and the day order is queued. On a new device, use `openDesk` to resume directly. From the same initial state, repeat after viewing progress. Check attempts and receipts by original ID. Both paths should attempt only the day order, exactly once. Checking the inbox alone misses intercepted retries. Opening the status page first can hide a failure to resume directly.

For a new feature without precedents, combine allowed actions on one order. If one client stops delivery and another resumes from a stale page, who knows whether sending is still allowed? Check whether the service can decide directly.

An approved example can also document a trade-off. In a terminal with 9×18 pixel cells, 60 columns and 30 rows, a team chooses to display a 700×100 pixel image at 60 columns by 4 rows. It favors full width even though 56 columns by 4 rows preserves proportions more closely. Other terminals keep their existing behavior.

</details>

If evidence is scarce and reversal difficult, test the deciding difference within scope. Keep choices needing human judgment in the [task record](task.md). Implementation details alone cannot establish accepted tolerances. When only real use can settle a choice, first check existing jobs and receipts. Schedule a [follow-up](../standard/3-quality.md#31-project-health-checks) if needed. Adoption does not enable observation automatically.

Keep approved compatibility examples and their tests in the project. Routing does not load historical call samples or edit project files.

## 2. Register the project

For a local trial without configuration, see [adoption tiers](../kit/docs/setup.md). The following example writes project configuration and installs Git hooks. It assumes a local `main` branch and authority to configure checks, install hooks and run `bun test` offline in an isolated tree without `.git`. Use `--no-hooks` for self-managed hooks. A missing required hook blocks acceptance.

```sh
dn init --target-branch main --quick "bun test" --full "bun test"
```

### Check the result

1. Check `ok`, `configAction`, `installedHooks` and `skippedHooks`. Setup can partially succeed. Inspect existing state before retrying. Use `--update-config` to merge selected settings. Require explicit permission for `--force-hooks`.
2. Use `dn audit` to check Git hook status, target branches and effective commands. Verify host hooks separately. With `dn init`, use `--commit` for a read-only commit check (defaults to the quick check), `--fix` for explicit repair and `--allow` for the reviewed exception file. Wrap multi-step commands in a project script.
3. Confirm authority for every command, dependency and side effect before running `dn audit --probe`. Commands from working tree configuration execute in a copy of HEAD and can still write outside it. Require `probe.status=passed` and inspect `probe.results`, `blockers` and `uncovered` even on exit 0. Review and land approved configuration on the target baseline before registering formal work.

Keep a stable project ID and durable task records. Preserve existing ledgers, backups, approvals and pending operations through upgrades. Before migrating state, stop writers, back up and rehearse on a copy. Resolve missing or conflicting records at their original source before proceeding. Never overwrite newer writes with an old backup. The [operation store](../kit/docs/workflow.md#track-interruptible-external-writes) defaults to the Git common directory. Check the original store across clones.

## 3. Try a task

### Direct change

For a known, bounded, reversible fix that preserves contracts, core journeys and key guarantees, query the route.

```sh
dn route --task "Correct a typo in the checkout message" --direct
```

Verify the outcome independently. When authorized to commit, stage the relevant files and run `dn gate commit`. Require `ok=true`, `guard.verdict=pass` and `checkStatus=passed`. Check coverage gaps with the native runner and independently verify exceptions against approved diffs. For standalone diagnosis use `dn guard tests`. Direct target updates still require trusted full verification.

### Formal change

This example follows a checkout change on a task branch. Record actual task and session identities. Combine responsibilities where independence permits. Check authority separately for each write.

1. **Author.** Run `dn route --task "Retry checkout after a timeout" --core-product`. Expect `formal` and `prior_review=true`. Routing is stateless. Read `currentCards` first and retain later duties. Register the task ID, revision, risk facts, target refs and applicable remotes in the [task record](task.md). Bind the exact plan, architecture, models, independent expectations and recovery checks by digest.
2. **Prior review.** Before implementation, a fresh non-author checks [all four criteria](../standard/2-workflow.md#23-design-review-and-modeling). Record the signed verdict and evidence against the frozen inputs. Proceed only on `PASS`. Re-register and repeat review for changed inputs.
3. **Implementation.** Implement and verify against the approved plan. Bind the approved plan and implementation to the exact candidate in the task record. Check the staged tree as above. After an authorized task commit, confirm a clean working tree and capture the base and candidate.

   ```sh
   BASE_SHA=$(git rev-parse --verify 'refs/heads/main^{commit}')
   CANDIDATE=$(git rev-parse --verify 'HEAD^{commit}')
   dn verify --mode quick --base "$BASE_SHA"
   ```

   Require a passing [receipt](../kit/docs/workflow.md#collect-a-verification-receipt) and attach it to the record. Give the exact SHAs and original records to the reviewer.

4. **Independent review.** A fresh non-author runs `dn review prep --base "$BASE_SHA" --candidate "$CANDIDATE"`. Check the returned identities, guard, full diff and risk signals. Personally replay critical paths in the clean `worktreePath`. Preserve original evidence outside the copy and record a [signed verdict](../standard/2-workflow.md#25-independent-review) tied to the commit and tree. Mandatory failure means `FAIL` even with gaps. Otherwise missing evidence means `PENDING`. Only complete checks can earn `PASS`. Transfer sign-off if the reviewer's code or assertions enter the candidate. Use the returned `cleanupCmd` after review.
5. **Integration.** Confirm the task branch `HEAD` matches the reviewed commit and the target still matches the baseline. Run `dn gate integrate --base "$BASE_SHA"` from the task branch. Require trusted full verification of the combined tree, all applicable independent approvals and integration authority. Repeat verification and review if either SHA moves. After authorized integration, confirm the landed commit and tree. For authorized remote delivery, verify [each pushed ref](../standard/5-delivery.md#53-push-and-release) at its destination.
6. **Closure.** Record each target, result, exit code, gap, unrun check and open obligation against the exact candidate. Link each finding to its resolution and replay. Distinguish review, authorized acceptance and delivery. Verify permission and content before sharing any handoff.

## 4. Verify adoption

Record the decision maker, environment, primary branch, actual push URL and periodic health checks that inform decisions. Record existing static violations and add characterization tests before editing untested modules. Review [admission criteria](../standard/3-quality.md#32-prevent-repeat-findings) before approval to retire or reduce existing checks. Mixed teams enforce trusted full checks, `dn guard tests --base <target>` and independent approval in remote CI and branch protection.

To test host loading, try a real request in a fresh session on an isolated repository. Avoid hints about skill names or file locations. Observe whether the agent finds project trade-offs and interfaces before its first decision. Test explicit invocation separately. Record automatic loading as unknown if you cannot observe it.

In an isolated repository, verify that a simple task passes, a weakened assertion is blocked, and a formal task stops on missing evidence and passes once complete. Trigger the actual hooks on initial and later pushes. Compare test discovery with the real runner. Report uncovered languages, paths and dynamic behavior.

For multiple targets, track the task, target, operation ID and applicable budget before dispatch. Proceed only within the approved budget and scope. Extra budget grants no authority. Preserve reservations on unknown outcomes and query the original operation read-only. Require fresh full checks for target updates and inspect `fullCheck` and applicable push `fullChecks`. A skipped check after a failed preflight cannot count as passed.

| Exception and exact diff | Risk and substitute protection | Approval, expiry and reversal | Verification |
| --- | --- | --- | --- |
| `<none or details>` | `<replacement>` | `<decision maker and date>` | `<command and exit code>` |
