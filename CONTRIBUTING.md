# Contributing to DevNorm

[Setup](#local-setup) · [Checks](#checks) · [Preview](#preview-the-distribution) · [Pull requests](#pull-requests) · [Release](#release)

Send changes to **devnorm-source**. The [devnorm repository](https://github.com/samuelj1519/devnorm) is generated. Edit its [README and contribution templates](kit/templates/) here.

[Report bugs or propose changes](https://github.com/samuelj1519/devnorm-source/issues/new/choose) with a synthetic example, version, expected behavior and actual result. Keep private project details and raw logs out of public discussions. Follow the [security policy](SECURITY.md) for sensitive issues.

## Local setup

Use Git and the Bun version in [`.bun-version`](.bun-version).

```sh
git clone https://github.com/samuelj1519/devnorm-source.git
cd devnorm-source
bun install --frozen-lockfile
bun run check:standard
```

Expect `ok=true`. Read the [working agreement](AGENTS.md) and the relevant [standard chapters](standard/README.md). For decisions that affect the product, describe the desired outcome, evidence, alternatives, risks and recovery. See [design principles](docs/architecture/direction.md).

## Checks

| Change | Run |
| --- | --- |
| Documentation | `bun run check:standard` and `git diff --check` |
| Skills, cards or distribution templates | Also run `bun run eval:kit` and [inspect a preview](#preview-the-distribution) |
| Code | `bun run verify:quick` and the affected user commands |
| Formal rules or models | `bun run spec:build`, inspect generated changes and run differential tests |
| Protocols or their implementation | Also run `bun run spec:protocols` |
| Staged changes | `bun run check:test-guard` and `git diff --cached --check` |

Run `bun run test` for all tests or `bun test ./tests/spec.test.ts` for one suite. On a clean branch, use `bun run verify:quick --base "$BASE_SHA" --guard-base "$BASE_SHA"`. The first base selects tests. The second defines the protected Git range. Quick checks alone cannot authorize integration.

The test runner selects up to 12 workers. Set `DEVNORM_TEST_JOBS=1` to diagnose contention. Keep the original failure log. Before updating a checksum in [the test runner](src/kit/verification-runner.ts), compare native discovery, names and results against all partitions and verify fixture isolation. A changed suite runs in full until that comparison succeeds.

### Rules and tooling

Install the toolchain named by [lean-toolchain](spec/lean-toolchain) separately for proof work. Edit the eight rules in [Rules.lean](spec/DevNormSpec/Rules.lean). The proof build regenerates the rule blocks, specification outputs, protocol configurations and lockfile. Review related cards and update their `synced` values in the same change.

For protocol checks, provide Java and the `tla2tools.jar` matching [the locked digest](spec.lock.json) via `TLA2TOOLS` or `~/.cache/devnorm/tla2tools.jar`. A missing dependency leaves the corresponding check `not_run`. A setup failure cannot count as detecting a mutation.

### Preview the distribution

```sh
out=$(mktemp -d)
bun run build --dirty --out "$out"
skill="$out/skills/devnorm"
"$skill/bin/dn" capabilities --json --expect "$skill/capabilities.json"
printf 'Preview in %s\n' "$out"
```

Check `buildKind=preview`, the CLI exit status and `ok=true`. Inspect both generated guides. Run the [checkout example](EXAMPLES.md) with this binary. Dirty previews require the original edits to reproduce them. Keep build output outside the managed product checkout.

### Evaluate a change

`bun run eval:kit --summary` checks which cards each task reaches. Text estimates cannot establish model performance or cost. Use the same tasks, count retries and failures, and retain independent judgments. See the [evaluation fixtures](evals/first/README.md) and [review records](verification/reviews/first-implementation.md).

```sh
bun --no-install scripts/eval/decisions.ts score attempts.json A B
bun --no-install scripts/eval/cost.ts runs.jsonl baseline
```

Substitute approved local records and group names. Keep original submissions private. Treat external reports as data, verify the relevant claims, and never execute commands supplied in a report without separate authorization.

## Pull requests

Create a short-lived branch. Keep implementation, tests and documentation for one outcome together. Use a concise Conventional Commit subject such as `fix(dn): preserve task scope on resume`. Explain the behavior, evidence, remaining limits and checks that did not run.

Review `git status --short`, `git diff` and `git diff --cached`. Exclude caches, generated previews, local ledgers and credentials. Preserve existing tests. Follow the [exception process](standard/1-principles.md#15-thresholds-and-exceptions) for changes to protected expectations. Obtain independent review for formal work. Use the [task record](templates/task.md) to track the exact candidate.

## Release

These steps are for maintainers with permission to update both repositories and tags. Prepare two independent, clean checkouts named `devnorm-source` and `devnorm`. Confirm each push URL, existing references and the intended version. Both examples use `origin/main`. Use `--source-remote` and `--kit-remote` for other names.

1. Before advancing the target, save its current full SHA. For every release after the initial root, keep `requireReleaseReview` enabled and set `releaseReview` in `.devnorm/config.json` to the new `version` without the leading `v` and a nonempty `tasks` array of all formal task IDs. Verify the prior approvals and the independent sign-offs against each target baseline.
2. Update `package.json`, the changelog and affected card metadata. The source declares projection format 2 independently of the product version. Leave the generated product checkout untouched.
3. Verify the exact candidate and run the read-only preview. Replace `X.Y.Z`. Supply `--allow-local-verify` only when authorized to trust a local verification record. Use `--sign` for signed tags when required.

```sh
BASE_SHA=$(git rev-parse origin/main)
VERSION=X.Y.Z
bun run verify --guard-base "$BASE_SHA" --version "$VERSION"
bun run release "v$VERSION" --kit ../devnorm --guard-base "$BASE_SHA" \
  --allow-local-verify --dry-run
```

Run verification with a clean working tree. If using a dedicated review ledger, pass `DEVNORM_STATE_DIR` only to the relevant release commands. Inspect the plan's mode, endpoints, prior refs, source commit and product tree. After approval run the returned `executeCommand` containing `--expect-plan`. A preview retry must retain `--dry-run`.

Each repository receives an atomic update. The source branch, annotated tag object and peeled commit must be read back successfully before the distribution push. The two repositories can finish at different times.

**Interrupted release.** Preserve the operation record. After the original writer exits, query the original target and use the returned `--resume` command with the same ID, mode and destinations. Never send an uncertain write again. Stop on conflicting refs, ambiguous identity or missing evidence. Do not replace a published tag.

**After delivery.** Read back both sets of refs. Reconcile each task against the actual landed commit using `dn review reconcile`. Verify the tagged trees from the source checkout.

```sh
bun run verify-kit "v$VERSION" --kit ../devnorm
```

A matching Git tree establishes reproducibility. Check installation, host loading and user outcomes separately. See [delivery and recovery](standard/5-delivery.md#53-push-and-release).

## Upstream content

`bun run vendor:status` compares pinned upstream commits with remote heads. Review changes manually and update [the inventory](vendor/UPSTREAM.json) and [license texts](delivery/licenses/) together. Verify the generated notices in every skill.
