# Retire Legacy v1.4.x Compatibility, Grab-Bag Reliability Suites, and Obsolete Research Tests

- **Date**: 2026-12-24
- **Base commit**: `0d06833`
- **Approver**: `samuelj1519`
- **Scope**: Categories A, B, and C approved after the post-`v0.1.0` assertion value audit.

## Category A — Expired pre-`v0.1.0` Compatibility & Dead Code

Public DevNorm starts at `v0.1.0` (`devnormProjection: 2` and `hooks/cursor/hooks.json`). Removed:

- `v1` projection format branches (`compareSemver`, `resolveProjectionFormat`, `projectionFormat`, legacy `hooks/cursor-hooks.json` emission) from [build.ts](../../src/kit/build.ts) and deleted `kit/hooks/cursor-hooks.json`.
- Unused `isValidReleaseAttestation` from [verify.ts](../../src/kit/verify.ts) (all production callers use `isValidBoundReleaseAttestation`).
- `useHistoricalPackage` and `historicalSource` helpers from [kit-contract.ts](../../tests/kit-contract.ts).
- Obsolete `v1.4.0` boundary and `cursor-hooks.json` checks in [kit-capabilities.test.ts](../../tests/kit-capabilities.test.ts), [release-properties.test.ts](../../tests/release-properties.test.ts), [release-intent-fixture.ts](../../tests/release-intent-fixture.ts), [release-intent-properties.test.ts](../../tests/release-intent-properties.test.ts), and [workflow-properties.test.ts](../../tests/workflow-properties.test.ts).

## Category B — Migrated Unique Regressions & Retired Round-Based Grab-Bag Suites

Migrated the 6 unique regressions to their owning domain suites:

| Original test | New location |
| --- | --- |
| `TLC result classifier rejects ConfigFileException/255, deadlocks, timeouts, and accepts real exit 12/13 violations` | [spec.test.ts](../../tests/spec.test.ts) |
| `buildKit outDir refuses unmanaged non-empty dirs and Git repos, while allowing managed preview overwrites` | [kit-build-release.test.ts](../../tests/kit-build-release.test.ts) |
| `root dependency links leave the release tree clean without hiding neighboring edits` | [kit-build-release.test.ts](../../tests/kit-build-release.test.ts) |
| `release guards every actual main delta even when the pinned base and candidate trees match` | [kit-build-release.test.ts](../../tests/kit-build-release.test.ts) |
| `state dir normalizes to Git root, health run reports partial on mixed pass/not_run, audit detects hook mismatch, and report check verifies HEAD & failures` | [health-lifecycle.test.ts](../../tests/health-lifecycle.test.ts) |
| `default verification guards the committed delta from upstream, origin or the parent` | [verify-fail-fast.test.ts](../../tests/verify-fail-fast.test.ts) |

Retired the 5 redundant round-based suites: `tests/reliability-r2.test.ts`, `tests/reliability-r3.test.ts`, `tests/reliability-r4.test.ts`, `tests/reliability-r5.test.ts`, `tests/reliability-v14x.test.ts`. Updated cross-references in [delivery-properties.test.ts](../../tests/delivery-properties.test.ts), [verification-runner.test.ts](../../tests/verification-runner.test.ts), [workflow-properties.test.ts](../../tests/workflow-properties.test.ts), [verify.ts](../../src/kit/verify.ts), and [verification-runner.ts](../../src/kit/verification-runner.ts).

## Category C — Retired Obsolete Research/Evaluation Tests & Scripts

Deleted the 8 offline research-script test files (`eval-trace`, `observed-usage`, `eval-first`, `context-pilot`, `eval-cost`, `eval-decisions`, `eval-sandbox`, `first-replay`) and 7 unused research scripts under `scripts/eval/` (`pilot.ts`, `record.ts`, `trace.ts`, `assess.ts`, `sandbox.ts`, `first.ts`, `route-matrix.ts`). Kept [eval-kit.test.ts](../../tests/eval-kit.test.ts) and the referenced `scripts/eval/{cli,decisions,cost}.ts`.

## Recovery

To restore any retired file or compatibility path, revert to commit `0d06833`.
