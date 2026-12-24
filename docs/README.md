# DevNorm documentation

DevNorm pairs an engineering standard with agent skills and a command-line tool. Start with the question you need to answer.

## Use DevNorm

- **What would the agent do?** [Try two read-only requests](../README.md#try-it-from-source), then [compare the outcomes of a payment timeout](../EXAMPLES.md).
- **How do I bring it into an existing project?** [Inspect and register a project](../kit/docs/setup.md). Adapt the [project instructions](../templates/adoption.md#1-project-instructions) to your repository.
- **How do I get a change reviewed?** Use the [task template](../templates/task.md), follow the [review walkthrough](../kit/docs/workflow.md#formal-example-with-local-delivery) and [check delivery](../kit/docs/workflow.md#verify-a-remote-result-and-read-the-delivery-report).
- **What happens after a failed check?** [Investigate recurring failures](../kit/docs/health.md) or [recover an installation](../kit/docs/troubleshooting.md).

## Understand the design

| Question | Starting point |
| --- | --- |
| Which rules apply to this task? | [Development standard](../standard/README.md) and [routing decisions](../spec/generated/decision.md) |
| What can the checks establish? | [Architecture and verification](architecture/design-and-verification.md) |
| Why is guidance loaded in stages? | [Design direction](architecture/direction.md) |
| How do we compare designs and first attempts? | [Design decisions](architecture/design-decisions-and-first-implementation.md) and [evaluation method](../evals/first/README.md) |
| How do I record a trade-off? | [Architecture decision template](../templates/architecture-decision.md) |

## Contribute or maintain

[Set up a branch](../CONTRIBUTING.md#local-setup) and [run checks](../CONTRIBUTING.md#checks). Use the [distribution map](../kit/README.md#edit-the-right-file) to find a user-facing file. The [release guide](maintainers/releasing.md) covers paired tags, verification and interrupted pushes. Use [local feedback triage](maintainers/feedback.md) to collect and review observations across local projects outside Git repositories.

[Get support](../SUPPORT.md) · [Report a security concern](../SECURITY.md) · [Source home](../README.md)
