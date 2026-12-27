# Working on DevNorm

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the current request. The [development standard](standard/README.md) is versioned with the source. Preserve the user's goal, latest decisions, constraints and scope of authorization. Verify important assumptions at the actual entry point.

- When maintaining DevNorm, apply the [design principles](docs/architecture/direction.md). Explain which outcome a rule protects and when it could retire. Keep common guidance small, methods optional and software controls effective. Distinguish MUST, SHOULD and MAY as defined in the [standard](standard/README.md).
- Use the Bun version in `.bun-version`, TypeScript, Git and `bun.lock`. Do not install tools at runtime. TLC is a separate optional prerequisite.
- Define the eight core rules in [rules.ts](src/spec/rules.ts). After changing `src/spec/rules.ts`, run `bun run spec:sync` to update generated `devnorm:rule` blocks. Never edit generated `devnorm:rule` blocks by hand. Optional TLA+ protocol checks live under `spec/protocols/` (`bun run spec:protocols`).
- Before implementing material changes to core workflows, commitments, authority or trust, shared writes or ordering, data integrity, migration, recovery or irreversible effects, record the exact plan, architecture, applicable models, test design and independent [prior review](standard/2-workflow.md#23-design-review-and-modeling).
- A fresh non-author session reviews the exact formal candidate on a clean copy (`dn review prep`). If the reviewer contributed retained code or assertions, hand off sign-off to another non-author.
- Preserve existing tests. Before commits and integration, run `bun run check:test-guard` on the exact changes. Investigate skipped tests, removed assertions, test renames and changes to both implementation and expectations.
- Check documentation with `bun run check:standard` and `git diff --check`. Check code with `bun run verify:quick`. Before integration and release, run `bun run verify --guard-base "$BASE_SHA" --version X.Y.Z` on the pinned combination. Follow the [release procedure](CONTRIBUTING.md#release) and verify both tagged trees.
- Obtain separate authority for commits, integration, tags, pushes, installation and publication. Honor existing approvals. Never retry an uncertain write without checking the original operation.
