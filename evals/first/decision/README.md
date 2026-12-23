# Compare design guidance

These three cards are inputs for an isolated preview. The regular build reads cards from `kit/cards/`. Projects need no feature flag, stored examples or historical lookups during routing.

## Build the two variants

Use two clean local checkouts of the same commit and verify their dependencies. In the trial checkout, replace only the three cards and run the checks from the repository root.

```sh
cp evals/first/decision/design.md evals/first/decision/prior-review.md evals/first/decision/implement.md kit/cards/
bun run check:standard
bun run eval:kit --summary
bun run build --dirty --out dist/decision-preview
```

In the untouched control checkout, use the same build flag so the build mode does not change the CLI or its capability manifest.

```sh
bun run build --dirty --out dist/decision-control
```

Keep both previews local. Never use them to release or replace a shared installation. Outside the three cards, compare the skills, CLI and capability manifest byte for byte. The build regenerates documentation and metadata from the inputs and measurements.

## Compare outcomes

Confirm which cards actually reached the model. For the original request, separately assess the first design, first runnable version, first execution, self-correction, explicit rejection and total cost. Discard the isolated checkouts afterward. Leave the regular installation untouched.

The two coding tasks in the original trial used only the design and implementation cards. The effect of the prior-review card remains unmeasured. See [evidence and limits](../../../verification/reviews/goal-continuity.md#evidence).
