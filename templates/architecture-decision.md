# ADR-<number> — <decision title>

- **Status** — `<proposed, accepted or superseded by ADR-XXX>`
- **Date and approver** — `<YYYY-MM-DD>` · `<decision maker>`
- **Scope** — `<tasks, modules, contracts, data ownership or trust boundaries>`

## Context

Link the request and latest effective decisions. Who is blocked and at which step? Include an original example, the priority outcome and unacceptable consequences. Separate facts, assumptions and open questions.

Identify the deciding rules and their precedence, object identities and authoritative sources, legal states, final writer, transaction boundaries and recovery limits.

## Decision

For a nontrivial change, compare at least two materially different viable options. Include the current approach where useful. Eliminate options that break commitments first. Compare the rest over the same maintenance period and load, with equivalent outcomes and protections. Record only preferences and differences that affect this decision.

| Viable option | What it removes | Who bears cost and risk, and when | Grounds for choosing or declining |
| --- | --- | --- | --- |
| `<A>` | `<rule, state, dependency or bottleneck>` | `<setup, operations and each use>` | `<measurements, constraints and uncertainty>` |
| `<B>` | `<same terms as A>` | `<same terms as A>` | `<measurements, constraints and uncertainty>` |

State the chosen option, rationale, remaining risks and maintenance owner. Link original evidence that could change the choice. Explain how to verify it, which decisions to reopen if it fails or is missing, and what work can continue independently.

## Consequences and safeguards

For success, likely errors and recovery, explain who decides, when evidence becomes available and which steps add or remove costs. Link the [task record](task.md), independent expectations, verification entry points, models and cost comparisons.

## Migration and rollback

Describe how to preserve compatibility for existing callers, migrate and validate existing data and handle in-flight or completed operations. Specify when to stop, roll back or reconsider the design.
