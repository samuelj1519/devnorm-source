# Release DevNorm

A release pairs a reviewed source commit with a generated distribution. Both repositories receive a `main` update and an annotated tag named `vX.Y.Z`. Each repository updates its own two refs atomically. A failure can leave the source published while the distribution is pending.

These instructions start after the first release. Confirm authority for integration, tagging and pushing separately. Follow the [delivery standard](../../standard/5-delivery.md#53-push-and-release) and keep the original review ledger and operation records available throughout.

## Pin the starting point

Use independent, clean sibling checkouts named `devnorm-source` and `devnorm`. Run these commands from the source checkout. Here `origin` means the official repository in **each** checkout. If you use different names, substitute them throughout and supply `--source-remote` and `--kit-remote` to the release command.

```sh
git remote get-url --push --all origin
git -C ../devnorm remote get-url --push --all origin
git status --short --branch
git -C ../devnorm status --short --branch
```

Check that the destinations are `samuelj1519/devnorm-source` and `samuelj1519/devnorm`. Confirm each fetch URL refers to the same repository as its push URL. Fetch **before advancing local main**. Save the full SHAs with the release record.

```sh
git fetch origin main
git -C ../devnorm fetch origin main
BASE_SHA=$(git rev-parse --verify refs/remotes/origin/main)
KIT_BASE=$(git -C ../devnorm rev-parse --verify refs/remotes/origin/main)
printf 'Source %s\nDistribution %s\n' "$BASE_SHA" "$KIT_BASE"
```

Confirm each local `main` still matches its saved baseline. Keep the distribution checkout on `main` and leave its files untouched. If a destination advances during preparation, recheck the baseline, reviews and verification before continuing.

## Register both source targets

Before implementation, [register the plan](../../kit/docs/workflow.md#formal-example-with-local-delivery) for each formal source task with `--target-ref refs/heads/main --remote origin`. Use the actual source push remote. Check `dn handoff --task T1 --format json` with the real ID and confirm separate local and remote targets at the saved baseline. A local-only registration cannot record remote delivery. Resolve missing targets before advancing either branch.

## Prepare the candidate

1. Choose an unused version. Update `package.json`, [CHANGELOG.md](../../CHANGELOG.md) and affected card metadata on a task branch. The `devnormProjection` format is independent of the product version.
2. Keep `requireReleaseReview` enabled in `.devnorm/config.json`. Set `releaseReview.version` to the new version without the leading `v`. Set `releaseReview.tasks` to a nonempty array of all formal task IDs, each listed once.
3. Confirm prior approvals and independent sign-offs for the exact candidate and each target baseline. Follow the [integration checks](../../standard/2-workflow.md#27-integration-and-closure). If the ledger is in a dedicated directory, supply the same `DEVNORM_STATE_DIR` to the relevant review and release commands.
4. On the clean candidate branch, confirm `HEAD` is the reviewed commit. Run full verification against the saved source baseline. It must be a strict ancestor of the candidate.

```sh
CANDIDATE=$(git rev-parse --verify HEAD)
VERSION=$(bun -p 'require("./package.json").version')
git merge-base --is-ancestor "$BASE_SHA" "$CANDIDATE" &&
  test "$BASE_SHA" != "$CANDIDATE" &&
  bun run verify --guard-base "$BASE_SHA" --version "$VERSION"
```

Stop on any failure. Require `ok=true`, `cleanWorkingTree=true` and a verification record matching the commit, tree, version and guard base. After integration is authorized, fast-forward **local** source `main` to that same commit. Leave the remote update to the release command.

```sh
git switch main &&
  test "$(git rev-parse HEAD)" = "$BASE_SHA" &&
  git merge --ff-only "$CANDIDATE" &&
  test "$(git rev-parse HEAD)" = "$CANDIDATE"
```

If any step fails, inspect both checkouts before proceeding. A different integration commit requires fresh review and verification.

## Preview and publish

Run the preview from clean source `main`. Outside CI, the example assumes explicit authorization to trust the local verification record in `.cache/verify/`. Use `--sign` in the preview when signed tags are required.

```sh
bun run release "v$VERSION" --kit ../devnorm --guard-base "$BASE_SHA" \
  --allow-local-verify --dry-run
```

Inspect `ok`, `executeMode`, both destinations, old branch and tag values, `sourceCommit`, `kitTree`, changes and removed paths. Confirm the expected push mode and both saved baselines. For another preview use only `retryCommand` with `--dry-run`.

After approval, run the reviewed `executeCommand` containing `--expect-plan`. Keep its operation ID and receipt. The release tool builds from the committed source archive and checks the source branch, tag object and peeled commit before it pushes the distribution.

## Recover an interrupted release

Wait for the original writer to exit. Preserve the journal in `.cache/release-intents/` and inspect refs at the original push endpoints. Never repeat an uncertain write. If the receipt directs you to resume, use its `resumeCommand` with the original `--resume` ID, mode, repositories and destinations. Stop on conflicting refs, ambiguous identity or missing evidence. Never replace an existing published tag.

## Confirm delivery

Require both `sourceReadback.outcome` and `kitReadback.outcome` to be `confirmed`. Match each remote `main`, annotated tag object and peeled commit to that repository's receipt. For each source task, use `dn review reconcile` separately for local and remote delivery with its candidate ID, saved base and confirmed source commit. Include `--remote origin` only for the remote receipt. Keep the distribution receipt with the release record. From the source checkout, rebuild the tagged distribution and compare the complete Git tree.

```sh
bun run verify-kit "v$VERSION" --kit ../devnorm
```

Expect `ok=true`, matching tree IDs and no mismatches. Record installation, host discovery and user outcomes separately. Obtain authorization before installing or publishing anything else.

[Back to contributing](../../CONTRIBUTING.md) · [Documentation](../README.md)
