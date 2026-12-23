# DevNorm distribution sources

The builder reads this directory and produces the [installable repository](https://github.com/samuelj1519/devnorm). Edit the source here, then [preview the complete distribution](../CONTRIBUTING.md#preview-the-distribution).

## Quick start

[Install a published build](https://github.com/samuelj1519/devnorm#quick-start) or [try the local preview](../README.md#try-it-from-source). Verify `dn` and set `SKILL` before using any of the guides.

| I want to | Read |
| --- | --- |
| Inspect a repository and choose hooks | [Connect a project](docs/setup.md) |
| Register, review or resume work | [Work on a task](docs/workflow.md) |
| Detect missing checks and recurring failures | [Health and repair](docs/health.md) |
| Fix a mismatch, upgrade or remove DevNorm | [Troubleshooting](docs/troubleshooting.md) |

## Edit the right file

| Source | Result in the distribution |
| --- | --- |
| [router/](router/) and [cards/](cards/) | The main skill and the cards it loads for each task |
| [explicit/](explicit/) | Adoption, health and recall skills, each invoked by name |
| [hooks/](hooks/) | Optional host hook examples, separate from Git hooks |
| [templates/](templates/) | README and contribution guide with build-specific values, plus the pull request template |
| [docs/](docs/) | Topic guides copied into `docs/` |
| [Builder](../src/kit/build.ts) | CLI bundle, manifests, shared community files and license notices |

Keep guides readable here and in the built checkout. Use relative links between guides. Link to `../README.md#quick-start` for setup. A new guide also needs a path in the builder and a test for the generated output. Keep installation details outside skill prompts unless the agent needs them during a task.
