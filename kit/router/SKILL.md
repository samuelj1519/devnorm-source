---
name: devnorm
description: Plan and check work, including software changes.
---
Confirm the goal, commitments and allowed effects. Choose methods and depth. Combine or skip optional steps. Honor explicit steps and required checks. Each write needs authority. Verify outcomes and report gaps. For uncertain writes, query the destination read-only by original ID. Never resend while unknown.

Work alone when suitable. For delegation see `cards/design.md#delegation`. Other fields need no unrelated Git or CI steps.

## Software engineering

Include repo and system changes. In mixed tasks, route each write separately. Retain whole-task risks and limits. Pause if read-only wording hides a write. Use `dn route --task "<write>" [flags]` when unsure.

- **direct** — known, reversible, bounded, preserving contracts, core flows and guarantees. Run targeted checks and verify the real entrypoint.
- **formal** — core flows, contracts, persistent data/migrations, concurrency/state, auth/trust, irreversible effects, unbounded work, regressions or 2 failed repairs. Read `cards/design.md` and `cards/verify-design.md` and get required prior review before coding. Require independent final review.
- Unknown write — `cards/incident.md`, `dn op status --id <ID>` and destination lookup.

Load current cards only. Keep later duties. Verify `dn` origin on install/upgrade. Check hooks only via `dn audit`. Run `dn gate commit` before committing. Attach `dn verify --mode quick` on handoff or PR, `full` for integration. Explicit only — `devnorm-adopt`, `devnorm-verify-design`, `devnorm-health`.
