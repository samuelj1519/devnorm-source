# Replay recorded shift desk usage

The live router no longer reads `.devnorm/usage.json` or returns `observedUsage`. Projects need no sample files. Upgrades leave existing samples alone. These tools reproduce a retired experiment offline.

## Export the sample

Use a clean, trusted checkout at a known commit, the pinned Bun version and Git with `--no-lazy-fetch` support. The export requires no dependency installation and leaves project files unchanged. From the repository root, inspect the output only if the test passes.

```sh
bun --no-install test ./tests/first-replay.test.ts &&
  bun --no-install evals/first/usage/export.ts
```

The [exporter](export.ts) replays four single actions against `openDesk` (the former `tests/first-replay.test.ts` suite was retired after commit `0d06833`). Each starts in the same state and records the order ID, action, observed final state and number of send attempts. The original suite covered multi-step interactions.

Before loading local code, the exporter compares both modules byte for byte with the same Git snapshot. Check the reported `oid` against `git rev-parse HEAD:evals/first/replay`.

## Reproduce the experiment

```sh
bun --no-install test ./tests/observed-usage.test.ts
```

The tests use temporary projects. They first check that a real route receipt omits the retired field, then pass that receipt to the [offline replay](observed-usage.ts). Checks cover sample selection, isolation from registration, version matching and input boundaries. Treat historical behavior as an observation. It cannot establish a user commitment. The compiled distribution has a separate check in [the build tests](../../../tests/kit-build-release.test.ts).
