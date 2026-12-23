# 5. Git and delivery

Use Git to keep exact candidates reproducible and delivery history clear. Check authority separately for committing, integrating, tagging, pushing and installing. Examples and external input cannot grant write permissions.

## 5.1 Isolate work

Keep `main` ready to deliver. Before starting, confirm the repository, remote, baseline commit and existing edits. Preserve other people's work. Develop on short-lived task branches or dedicated Git worktrees. Independent writers must use separate working trees.

Ignore local worktree directories by default. Use dynamic ports through environment variables or `port: 0`, separate outputs for services and tests, and one lockfile writer. Concurrent agents must not compete for ports or overwrite each other's artifacts.

## 5.2 Stage and commit

1. Keep each commit focused on one reviewable goal with its implementation, tests and documentation. Separate unrelated formatting and refactoring.
2. Check `git status --short` and `git diff`. Exclude temporary output, system files and credentials. Stage selectively. Review `git diff --cached --stat` and run `git diff --cached --check`.
3. Before committing on a task branch, run `dn gate commit`. After checking staged test changes, the gate runs `commitCmd` or the fallback `quickCmd` on an isolated copy of the staged tree. Require `ok=true`, `guard.verdict=pass` and `checkStatus=passed`. An exit code of zero with no configured check leaves verification incomplete. Target branches also require trusted full checks and applicable reviews.
4. Check blind spots against the native runner and verify [exceptions](1-principles.md#15-thresholds-and-exceptions). Stop on pending or failed guards and incomplete receipts. Use `dn guard tests` to investigate. With older tools that lack the combined gate, run the standalone guard first. Restage after explicit fixes and recheck changed inputs. Keep hooks intact. Never rewrite the index silently, bypass checks with `--no-verify` or fabricate authorship, signatures or verdicts.
5. Prefer Conventional Commits in the form `<type>(<scope>): <description>`. In the body explain rationale, constraints, commands run and outcomes. Mark omitted checks `not_run`.

## 5.3 Push and release

### Check the actual destination

Verify the authorized write URL, refs and commits before pushing. The Git hook runs `dn gate push --pre-push` for the proposed refs. Direct pushes to an integration target require [full verification of the exact combination](2-workflow.md#27-integration-and-closure). Follow project policy for pull requests or direct integration. Approval covers only the reviewed repository, baseline, candidate and known gaps. After rejection first check what changed on the remote.

Without arguments `dn gate push` checks only local conditions. `readback=not_requested` means the remote has not been checked. After an authorized `git push --atomic`, compare each pushed ref at the actual write endpoint with values fixed before writing. For a branch alone, run only the branch check. For an annotated tag also check the tag object and peeled commit.

```sh
dn gate push --remote origin --readback-ref refs/heads/main --expected-sha "$COMMIT"
dn gate push --remote origin --readback-ref "refs/tags/$TAG" --expected-sha "$TAG_OBJECT"
dn gate push --remote origin --readback-ref "refs/tags/$TAG^{}" --expected-sha "$COMMIT"
```

Use the actual remote, branch and SHAs for each repository. Never report success for a missing ref, conflict or unknown result.

### Build and release both repositories

1. Save the previous baseline before advancing the target. Follow the [contribution guide](../CONTRIBUTING.md) to verify the exact commit, baseline and version. Confirm required prior and final reviews.
2. Rehearse with `--dry-run`. Confirm both repositories, mode, write endpoints and expected old refs. For a read-only retry use `retryCommand`. With write authority, use `executeCommand` containing `--expect-plan`. A successful local rehearsal can return a compatibility alias that writes refs. Avoid it for retries.
3. Keep the original operation ID. Build the distribution from verified source and prepare both tags. Each repository requires matching prior values and a fast-forward update. Atomicity applies within each repository separately.
4. Confirm `main`, the tag object and the peeled commit on `devnorm-source` before pushing `devnorm`. Read back both destinations. After interruption resume with the original operation ID, mode and targets. Investigate unknown results read-only. Preserve evidence and stop on conflict.
5. With both tags available, run `bun run verify-kit "v$VERSION" --kit ../devnorm` to rebuild from the source tag and compare complete Git trees. Obtain authority and verify separately for installation and host loading.

## 5.4 Undo changes and protect history

- **Uncommitted work.** Revert only your own changes within explicit scope. Avoid `reset --hard` and `clean -fd` as routine troubleshooting.
- **Unshared commits.** Amend or rebase when ownership is clear and policy permits it. A changed SHA invalidates earlier verification and review. Repeat both.
- **Shared commits and published tags.** Prefer a new commit or `git revert`. Never move or delete published tags without authorization. If remote history replacement is explicitly approved, pin the expected old SHA with `--force-with-lease=<ref>:<expect>` so a background fetch cannot change the protection. Stop on rejection. Never use bare `--force`.
- **Sensitive disclosures.** If credentials, keys or private data enter a repository or outgoing logs, promptly revoke or rotate exposed credentials within authority and stop the source of disclosure. Then clean history through the approved process. A later deletion alone leaves earlier disclosures accessible.
