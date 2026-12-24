# Phase 1: Remove Lean 4 pipeline, detached protocols, and residual eval assets

Approver: `samuelj1519` (authorized 2026-12-24 in DevNorm 2.0 refactor approval).

## Summary

Replace the Lean 4 build/export pipeline with an executable TypeScript reference spec (`src/spec/rules.ts`) that exhaustively generates and checks all 64 routing combinations, retain `ReleaseRefs.tla` and `Retry.tla` as optional standalone protocol models (dropping `InputGate.tla` and `Dispatch.tla`), and remove residual research evaluation assets (`evals/first/`, `evals/decisions.json`, `scripts/eval/{cost,decisions,review-snapshot}.ts`).

## Approved test-guard exceptions

| File | Rule | Reason & replacement protection |
| --- | --- | --- |
| `tests/review-snapshot.test.ts` | `delete-or-rename` | Deleted alongside retired research helper `scripts/eval/review-snapshot.ts` (never used in production CLI or runtime). |
| `tests/spec.test.ts` | `source-and-assertion` | Replaced `spec.json` / `spec.lock.json` / Lean kernel drift checks with direct verification of `getSpecIr()`, `evaluateRouteModel()` over all 64 rows, `renderGatesJson()`, `renderDecisionMarkdown()`, `computeSpecHash()`, and retained `OPTIONAL_PROTOCOLS` (`ReleaseRefs`, `Retry`). Rule-block tamper, card body, and forbidden reference checks remain intact. |
| `tests/delivery-properties.test.ts` | `source-and-assertion` | Updated generated README assertion from `verifiedTheorems.length + " audited Lean 4 theorems"` to `rules.length + " rules"` matching `kit/templates/README.md.tmpl`. |
| `tests/model-binding.test.ts` | `source-and-assertion` | Switched `spec.taskSamples` import to `TASK_MODEL_SAMPLES` exported from `src/spec/rules.ts`; exact expected boolean map and assertions are unchanged. |
| `tests/properties-and-diff.test.ts` | `pending` | Renamed differential suite/test titles from `Lean 4 SSOT` / `Lean 4 routeTable` to `TS reference model` / `reference routeTable` and switched import to `getSpecIr()` from `src/spec/rules.ts`; all 64-row differential assertions are unchanged. |
| `tests/dn.test.ts` | `source-and-assertion` | Updated `dn explain` assertion from removed Lean `theorems` field to `guards` and `cards` returned by `src/spec/rules.ts`. |

## Recovery

Restore any retired file or assertion from commit `0ced10d` if an independent caller requires it.
