## What changes for the user?

Describe the problem, the new behavior and one case that should stay unchanged. Link a public issue if available.

## How can a reviewer check it?

Give the smallest reproducible steps, expected outcome and actual results. List the commands you ran and identify any checks that remain `not_run`.

- [ ] I reviewed the diff for private data and unintended generated changes.
- [ ] I preserved existing tests and ran `bun run check:test-guard` on the staged changes.

## When applicable

- For skills, cards and user guides, inspect a generated preview. Include `bun run eval:kit` results and explain any change in what the agent reads.
- For rules or models, sync rule blocks with `bun run spec:sync`. Include any affected optional protocol checks and independent review evidence.
- For a new rule or check, describe the failure it catches and the simpler alternatives considered.
