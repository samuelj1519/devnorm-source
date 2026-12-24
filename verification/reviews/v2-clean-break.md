# DevNorm 2.0 Clean-Break Refactor (Phases 2–4)

Approver: `samuelj1519` (authorized 2026-12-24 in DevNorm 2.0 clean-break refactor approval; prior design review PASS recorded in swarm board `#10`).

## Summary

- **Phase 2 (CLI & Core)**: Replaced the legacy v1 SQLite ledger, role routing, static hooks, sentinel, and CAPA subsystems with the streamlined 15-operation `protocolVersion: 2` `dn` CLI (`dn verify`, `dn review prep`, `dn op record|status`, stateless `dn route`, zero-SQLite `dn init`/`dn audit`/`dn health run|feedback`, strict `.devnorm/config.json` v2 schema). Updated `src/spec/rules.ts` (`bounded-dispatch` + v2 card bindings) and ran `bun run spec:sync`.
- **Phase 3 (Guard v2)**: Added `src/guard/ai-antipatterns.ts` (`assertionless-test`, `tautological-or-mock-only-test`, `silent-catch`), `src/guard/secrets-scope.ts` (AWS/GitHub/AI/PEM/private-local-path scanning + optional scope guard), deduplicated `v2Snapshots` in `src/guard/test-guard.ts`, and `tests/guard-v2.test.ts`.
- **Phase 4 (Capability Pack)**: Streamlined `kit/` to 1 concise router (`<= 20` lines), 7 core cards, 3 explicit skills (`devnorm-adopt`, `devnorm-verify-design`, `devnorm-health`), removed `kit/hooks/`, and updated `evals/scenarios.json` (7/7 scenarios, 7/7 cards, 8/8 rules).

## Retired legacy tests

Deleted 18 test files covering strictly removed v1 SQLite/budget/task/resume/handoff/plan/acceptance/repair/CAPA/sentinel modules:

- `tests/acceptance.test.ts`
- `tests/behavior-acceptance.test.ts`
- `tests/budget-targets.test.ts`
- `tests/feedback.test.ts`
- `tests/health-lifecycle.test.ts`
- `tests/ledger-bridge.test.ts`
- `tests/plan-set.test.ts`
- `tests/repair-route.test.ts`
- `tests/sentinel.test.ts`
- `tests/stage-handoff.test.ts`
- `tests/task-delivery.test.ts`
- `tests/task-resume.test.ts`
- `tests/task-resume-association.test.ts`
- `tests/task-resume-edits.test.ts`
- `tests/task-resume-fixture.ts`
- `tests/task-resume-inheritance.test.ts`
- `tests/task-resume-restoration.test.ts`
- `tests/task-resume-staged.test.ts`

## Updated retained tests

Updated to match the approved v2.0 contract (`protocolVersion: 2`, 7 cards, 3 explicit skills, zero SQLite, strict `ProjectConfigSchema`, removed `--brief`/`--task-id`/`--finding`/`releaseReview`):

- `tests/delivery-properties.test.ts`
- `tests/dn.test.ts` (supplemented by `tests/dn-v2.test.ts`)
- `tests/eval-kit.test.ts`
- `tests/feedback-store.test.ts`
- `tests/kit-build-release.test.ts`
- `tests/kit-capabilities.test.ts`
- `tests/kit-guidance.test.ts`
- `tests/model-binding.test.ts`
- `tests/properties-and-diff.test.ts`
- `tests/release-intent-properties.test.ts`
- `tests/release-properties.test.ts`
- `tests/spec.test.ts`
- `tests/workflow-properties.test.ts`

## Replacement protection

- `tests/dn-v2.test.ts`: positive and negative coverage for all 15 v2 CLI operations (`capabilities`, `ProjectConfigSchema`, `route`, `explain`, `init`, `health feedback`, `verify`, `review prep`, `op record|status`, `gate commit|integrate|push`).
- `tests/guard-v2.test.ts`: positive and negative coverage for AI anti-patterns, secret/private-path scanning, scope guard, and `runGitTestGuard` rename/error-mode integration.

## Recovery

Restore any retired module or test file from `main` (`0ced10d`) or Phase 1 (`4f86a07`).
