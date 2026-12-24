# Fix `dn op` `safeToRetry` for confirmed `failed` and troubleshooting exit code

Reviewer finding: swarm board `#19` (`@verifier`).

- `src/dn/op.ts`: set `safeToRetry: latest.status === "failed"` (was hardcoded `false`), matching contract `#7`, `kit/cards/incident.md`, and `kit/docs/workflow.md`.
- `kit/docs/troubleshooting.md`: updated `incomplete-route-facts` exit code from `2` to `1` to match `src/dn/cli-core.ts`.
- `tests/dn-v2.test.ts`: updated `failed` assertion to `safeToRetry === true` and added explicit `safeToRetry === false` assertions for `started`, `unknown`, and `succeeded`.
