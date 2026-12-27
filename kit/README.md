# DevNorm distribution sources

The builder reads this directory and produces the [installable repository](https://github.com/samuelj1519/devnorm). Edit the source here, then [preview the complete distribution](../CONTRIBUTING.md#preview-the-distribution).

## Quick start

[Install a published build](https://github.com/samuelj1519/devnorm#quick-start) or [try the local preview](../README.md#try-it-from-source). Verify `dn` once on install or upgrade before using the guides.

| I want to | Read |
| --- | --- |
| Choose L0/L1/L2 adoption and optional hooks | [Connect a project](docs/setup.md) |
| Route, verify, review or deliver work | [Work on a task](docs/workflow.md) |
| Run health checks and draft feedback | [Health checks](docs/health.md) |
| Fix a mismatch, upgrade or remove DevNorm | [Troubleshooting](docs/troubleshooting.md) |

## Edit the right file

| Source | Result in the distribution |
| --- | --- |
| [router/](router/) and [cards/](cards/) | The shared entry point and 7 on-demand software cards, including [delegation](cards/design.md#delegation) for any field |
| [explicit/](explicit/) | Explicit-only skills (`devnorm-adopt`, `devnorm-verify-design`, `devnorm-health`) |
| [templates/](templates/) | README and contribution guide with build-specific values, plus the pull request template |
| [docs/](docs/) | Topic guides copied into `docs/` |
| [Builder](../src/kit/build.ts) | CLI bundle, manifests, shared community files and license notices |

Keep guides readable here and in the built checkout. Use relative links between guides. Link to `../README.md#quick-start` for setup. A new guide also needs a path in the builder and a test for the generated output. Keep installation details outside skill prompts unless the agent needs them during a task.
