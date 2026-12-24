# Remove Test Runner Regex Sharder

- **Date**: 2026-12-24
- **Base commit**: `7d0b899`
- **Approver**: `samuelj1519`
- **Scope**: [verification-runner.ts](../../src/kit/verification-runner.ts), [verify.ts](../../src/kit/verify.ts), [verification-runner.test.ts](../../tests/verification-runner.test.ts), `tests/task-resume*.test.ts`, `tests/release-intent*.test.ts`, [CONTRIBUTING.md](../../CONTRIBUTING.md), [protocols.yml](../../.github/workflows/protocols.yml)

## Rationale

Previously, [verification-runner.ts](../../src/kit/verification-runner.ts) maintained hardcoded SHA-256 checksums (`reviewedSuites`) for `tests/task-resume.test.ts` and `tests/release-intent.test.ts` and split them using title-length modulo `-t` regular expressions. Any single-byte edit silently disabled sharding and required manual checksum re-verification.

Splitting both suites verbatim into ordinary `.test.ts` files lets Bun parallelize natively at the file level without `-t` filtering, checksum allowlists, or title-length assumptions.

## 1-to-1 Test Migration

### `tests/task-resume.test.ts` (53 tests -> 6 files, 53 tests preserved verbatim)

Shared setup and cleanup moved to [task-resume-fixture.ts](../../tests/task-resume-fixture.ts).

| File | Tests |
| --- | --- |
| [task-resume.test.ts](../../tests/task-resume.test.ts) | 11 (tests 1–11, including `for (const cancel of [true, false])`) |
| [task-resume-inheritance.test.ts](../../tests/task-resume-inheritance.test.ts) | 11 (tests 12–22) |
| [task-resume-association.test.ts](../../tests/task-resume-association.test.ts) | 11 (tests 23–33) |
| [task-resume-staged.test.ts](../../tests/task-resume-staged.test.ts) | 10 (tests 34–43) |
| [task-resume-restoration.test.ts](../../tests/task-resume-restoration.test.ts) | 5 (tests 44–48) |
| [task-resume-edits.test.ts](../../tests/task-resume-edits.test.ts) | 5 (tests 49–53) |

### `tests/release-intent.test.ts` (18 tests -> 4 files, 18 tests preserved verbatim)

Shared setup and cleanup moved to [release-intent-fixture.ts](../../tests/release-intent-fixture.ts).

| File | Tests |
| --- | --- |
| [release-intent.test.ts](../../tests/release-intent.test.ts) | 4 (tests 1–4, including `for (const side of ["source", "kit"])`) |
| [release-intent-atomic.test.ts](../../tests/release-intent-atomic.test.ts) | 6 (tests 5–10, including `for (const competing of ["main", "tag"])`) |
| [release-intent-recovery.test.ts](../../tests/release-intent-recovery.test.ts) | 4 (tests 11–14) |
| [release-intent-properties.test.ts](../../tests/release-intent-properties.test.ts) | 4 (tests 15–18) |

## `tests/verification-runner.test.ts`

Three tests tied exclusively to the removed SHA-256 regex sharder were retired:

- `expensive title lengths run separately until their own suite changes`
- `partitioned runs preserve native discovery, dynamic titles and every failing worker`
- `a passing shard cannot hide an unnamed failure from the native runner`

They were replaced by `native file-level runs execute dynamic, multiline, unicode and unnamed tests without -t filtering`, verifying that native file-level execution runs dynamic, unicode, multiline, and unnamed failing tests without any `-t` filter.

In `the runner waits for every independent process and preserves every failure`, the progress assertion was updated from `"task-resume"` to `"other-1"` to match the simplified lane identifiers.

## Recovery

To restore the previous sharded layout and checksums, revert the changes back to commit `7d0b899`.
