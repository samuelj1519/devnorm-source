# DevNorm 2.0.0 release range test-guard review

Approver: `samuelj1519` (authorized 2026-12-24 for DevNorm 2.0.0 integration and release).

## Range

- Base (`origin/main`): `72f509cf12d16600b67e8180a958ef3fc0c5276e` (`v0.1.0`)
- Candidate: `refactor/v2` -> `main` (`v2.0.0`)

## Summary

This consolidated review record binds the exact cumulative `diffSha256` entries across the entire `v0.1.0..v2.0.0` range, covering the already-reviewed commits:

- `0d06833` — removed regex test sharder and split heavy suites (`verification/reviews/remove-test-sharder.md`)
- `0ced10d` — retired legacy `v1.4.x` / round-based suites and obsolete research eval tests (`verification/reviews/retire-legacy-and-redundant-tests.md`)
- `4f86a07` — replaced Lean 4 build/export pipeline with executable TypeScript reference spec `src/spec/rules.ts` (`verification/reviews/phase1-remove-lean-and-eval-cruft.md`)
- `ea6cdfe` — clean v2.0 break removing SQLite ledger, `dn budget`, heavy CAPA `dn health`, bash hooks, and `sentinel.ts`; adding `dn verify`, `dn review prep`, `dn op`, `test-guard` v2 (`ai-antipatterns.ts`, `secrets-scope.ts`), and 4-skill / 7-card capability pack (`verification/reviews/v2-clean-break.md`)
- `ec9505a` — fixed `dn op` `safeToRetry` semantics on terminal `failed` status (`verification/reviews/v2-op-safetoretry-fix.md`)
- Release prep commit — bumped version to `2.0.0`, updated `CHANGELOG.md` and `docs/maintainers/releasing.md`, and added historical v1 config compatibility regression coverage in `tests/dn-v2.test.ts`

## Verification

- Replaced/retained suites remain strictly protected with `tests/dn-v2.test.ts` and `tests/guard-v2.test.ts` covering all new v2 CLI and guard behaviors.
- All 48 cumulative `(rule, file)` exceptions in `verification/test-guard-allow.json` match the exact `diffSha256` against `72f509cf12d16600b67e8180a958ef3fc0c5276e`.

## Recovery

Every retired file and test remains recoverable from tag `v0.1.0` (`72f509cf12d16600b67e8180a958ef3fc0c5276e`).
