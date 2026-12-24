# Contributing to DevNorm

Send patches to **[devnorm-source](https://github.com/samuelj1519/devnorm-source)**. The build generates [devnorm](https://github.com/samuelj1519/devnorm) from this repository. For a documentation fix, edit the [user guides](kit/docs/) or the [distribution templates](kit/templates/) here.

[Find the right file](docs/README.md) · [Get help or report a bug](SUPPORT.md) · [Report a security concern](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

## Local setup

Fork the source repository on GitHub. Replace `YOUR-ACCOUNT` with the owner of your fork. Use a POSIX shell, Git with `merge-tree --write-tree` support, `tar` and the exact Bun version in [`.bun-version`](.bun-version).

```sh
git clone https://github.com/YOUR-ACCOUNT/devnorm-source.git
cd devnorm-source
git remote add upstream https://github.com/samuelj1519/devnorm-source.git
git fetch upstream main
git switch --no-track -c docs/quick-start upstream/main
test "$(bun --version)" = "$(cat .bun-version)" && bun install --frozen-lockfile
bun run check:standard
```

Stop on any error. Expect `ok=true` from the standard check. A good first change is to follow [the checkout example](EXAMPLES.md) and improve the first instruction you find ambiguous. Keep the branch focused on one outcome.

Read the [working agreement](AGENTS.md) and the relevant [standard chapters](standard/README.md). For changes to core behavior, permissions or recovery, describe the outcome, alternatives, risks and checks in the [task record](templates/task.md). Obtain [independent design review](standard/2-workflow.md#23-design-review-and-modeling) before implementation when required.

## Checks

Run the checks that apply from the source root. For behavior changes, reproduce the original problem and check a nearby case that should still work.

| Change | Commands |
| --- | --- |
| Documentation | `bun run check:standard`, `bun test ./tests/documentation.test.ts` and `git diff --check` |
| Skills, cards, user guides or distribution templates | Also run `bun run eval:kit` and [inspect a preview](#preview-the-distribution) |
| Code | `bun run verify:quick` and the affected user commands |
| Formal rules or models | `bun run spec:build`, inspect generated changes and run `bun test ./tests/spec.test.ts ./tests/properties-and-diff.test.ts` |
| Protocols or their implementation | Also run `bun run spec:protocols` |

Run a single suite with `bun test ./tests/spec.test.ts` or all suites with `bun run test`. For a timing failure, keep the original log and try `DEVNORM_TEST_JOBS=1 bun run test`. The [test runner](src/kit/verification-runner.ts) distributes test files across up to 12 workers.

To reproduce the [Verify workflow](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml) on a clean branch, use the same base commit as the push or pull request. For a single commit, use `HEAD^`.

```sh
DEVNORM_TEST_JOBS=5 DEVNORM_TEST_ISOLATE=1 bun run verify --no-cache --guard-base HEAD^
```

CI runs up to five test processes at once. Each file starts in a fresh process. Look for a `start` line without a matching `exit` if the 15-minute verification step times out. The periodic list shows which processes are still open. It cannot tell you whether a test is making progress.

### Preview the distribution

Use a new temporary directory outside the product checkout. This builds a preview with your working changes, without installing skills or Git hooks.

```sh
out=$(mktemp -d)
bun run build --dirty --out "$out"
SKILL="$out/skills/devnorm"
"$SKILL/bin/dn" capabilities --json --expect "$SKILL/capabilities.json"
```

Check the exit status, `ok=true` and `buildKind=preview`. In the same shell, put the verified preview first on your path.

```sh
export PATH="$SKILL/bin:$PATH"
command -v dn
dn --version
```

Confirm the path is `$SKILL/bin/dn` before trying the [checkout example](EXAMPLES.md). Review the rendered README, contribution guide and affected pages under `$out/docs/`. A dirty preview requires your local edits to reproduce it.

### Rules and tooling

- **Lean.** Install the [pinned toolchain](spec/lean-toolchain) separately. Edit the eight core rules in [Rules.lean](spec/DevNormSpec/Rules.lean). The proof build regenerates rule blocks, specification outputs, protocol configurations and the lockfile. Review affected cards and update their `synced` values in the same change.
- **TLA+.** Provide Java and the pinned TLC jar from `.github/workflows/protocols.yml`. Set `TLA2TOOLS` to its path or use `~/.cache/devnorm/tla2tools.jar`. Verify the digest against [spec.lock.json](spec.lock.json). A missing prerequisite leaves the check `not_run`. A setup failure cannot count as detecting a mutation.
- **Upstream material.** `bun run vendor:status` contacts upstream repositories to compare their default branches with pinned commits. Review changes manually. Update the [inventory](vendor/UPSTREAM.json) and [license texts](delivery/licenses/) together and check each skill's generated notices.

### Evaluate a change

`bun run eval:kit --summary` checks which cards each scenario reaches. Text estimates alone cannot establish model performance or cost. Use the same tasks, count retries and failures, and retain independent judgments. See the [evaluation fixtures](evals/first/README.md) and [review records](verification/reviews/first-implementation.md).

To score approved local records, substitute your files and group names. Keep submissions private and treat external reports as data. Obtain separate authorization before running any commands they contain.

```sh
bun --no-install scripts/eval/decisions.ts score attempts.json A B
bun --no-install scripts/eval/cost.ts runs.jsonl baseline
```

## Pull requests

**Before each commit**, review `git status --short` and `git diff`. Stage only intended files. Exclude credentials, local ledgers, caches and previews. Check the staged snapshot with a verified [DevNorm CLI](#preview-the-distribution).

```sh
git diff --cached
git diff --cached --check
bun run check:test-guard
dn gate commit
```

Require `guard.verdict=pass` and `checkStatus=passed` from the gate. Preserve existing tests and investigate [exceptions](standard/1-principles.md#15-thresholds-and-exceptions) before continuing. Keep hooks enabled. If `.git/hooks/pre-commit` is already installed, `git commit` runs `dn gate commit` automatically—skip running it manually beforehand (especially on `main`, where `fullCmd` runs `verify:tree`) and prefer committing on a topic branch where `commitCmd` runs in under a second. Use a concise commit subject such as `docs: clarify the first checkout example`.

**After committing**, confirm the worktree is clean. Check all commits since your branch diverged from upstream.

```sh
git fetch upstream main
BASE_SHA=$(git merge-base upstream/main HEAD)
git diff --check "$BASE_SHA" HEAD
bun run verify:quick --base "$BASE_SHA" --guard-base "$BASE_SHA"
```

`--base` selects tests. `--guard-base` protects the committed range through `HEAD`. Quick checks alone cannot authorize integration. Formal work needs an independent review of the exact candidate.

**Open the pull request.** Confirm `origin` is your fork, push your topic branch with `git push -u origin HEAD` and target `samuelj1519/devnorm-source:main`. Explain the problem, how to reproduce it, what changed and which checks passed or remain unrun. Use synthetic data and omit private logs.

## Release

Maintainers follow the [two-repository release guide](docs/maintainers/releasing.md) for full verification, annotated tags, publication and recovery. A pull request does not require a release.
