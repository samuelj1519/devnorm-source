# DevNorm source

[![Verify](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml/badge.svg)](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml)
[![TLA+ protocols](https://github.com/samuelj1519/devnorm-source/actions/workflows/protocols.yml/badge.svg)](https://github.com/samuelj1519/devnorm-source/actions/workflows/protocols.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DevNorm helps agents and people plan work, judge risk and check results. Start with the [common principles](standard/README.md#common-principles). Use [delegation](kit/cards/design.md#delegation) only when it helps. Choose any model and work alone or with collaborators.

Software engineering is the first fully supported field. Four skills and the `dn` CLI help protect tests, verify changes and check delivery. A standalone analysis or draft needs no Git or CI setup.

**[Install DevNorm](https://github.com/samuelj1519/devnorm#quick-start)** · [Documentation](docs/README.md) · [Development standard](standard/README.md) · [Contributing](CONTRIBUTING.md)

This repository contains the editable source for the [generated distribution](https://github.com/samuelj1519/devnorm). Open issues and pull requests here.

## Try it from source

Use Git, a POSIX shell and the [pinned Bun version](.bun-version). From the repository root, build a temporary preview. The commands install locked dependencies in this checkout and leave your global skills and Git hooks alone.

```sh
bun install --frozen-lockfile
bun run check:standard
out=$(mktemp -d)
bun run build --dirty --out "$out"
SKILL="$out/skills/devnorm"
"$SKILL/bin/dn" capabilities --json --expect "$SKILL/capabilities.json"
```

Check for `ok=true` and `buildKind=preview`. In the same shell, put this CLI first on the path and confirm that `command -v dn` prints `$SKILL/bin/dn`.

```sh
export PATH="$SKILL/bin:$PATH"
command -v dn
```

Compare two requests about the same checkout screen.

```sh
dn route --task "Correct a typo in the checkout message" --direct
dn route --core-product --task "Retry checkout after a timeout"
```

| Request | Expected route | Independent check |
| --- | --- | --- |
| A bounded text correction | `direct` | Read the corrected message on the affected screen. |
| Retrying an uncertain payment | `formal` with `prior_review=true` | Check the provider's receipt before allowing another charge. |

Routing is stateless and grants no authority to write. See the [worked example](EXAMPLES.md) for the failure cases and [verification walkthrough](kit/docs/workflow.md#integrate-and-push).

<details>
<summary>Run the formal workflow checks in a disposable project</summary>

From a task branch in a Git repository, verify and prepare an independent review copy with the preview CLI.

```sh
dn verify --mode quick
dn review prep --base main
```

Check the JSON receipt and clean up the review worktree with `dn review prep --cleanup <path>`.

</details>

## Where to make a change

| Goal | Entry point |
| --- | --- |
| Adopt DevNorm in a project | [Setup guide](kit/docs/setup.md) · [Adoption template](templates/adoption.md) |
| Change a rule or its explanation | [Core rules](src/spec/rules.ts) · [Standard chapters](standard/README.md) |
| Work on the CLI or test protection | [Commands](src/dn/) · [Test guard](src/guard/) · [Architecture](docs/architecture/design-and-verification.md) |
| Edit skills, user guides or host integrations | [Distribution sources](kit/README.md) · [Builder](src/kit/build.ts) |
| Check a contribution | [Local checks](CONTRIBUTING.md#checks) |

[Help and issues](SUPPORT.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
