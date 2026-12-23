# DevNorm source

[![Verify](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml/badge.svg)](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml)
[![TLA+ protocols](https://github.com/samuelj1519/devnorm-source/actions/workflows/protocols.yml/badge.svg)](https://github.com/samuelj1519/devnorm-source/actions/workflows/protocols.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DevNorm gives coding agents a way to decide when a change needs independent review, protect existing tests and check what actually reached a Git branch. It ships as four skills and the `dn` command-line tool.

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
dn route --task "Correct a typo in the checkout message" --direct --brief
dn route --brief --core-product --task "Retry checkout after a timeout"
```

| Request | Expected route | Independent check |
| --- | --- | --- |
| A bounded text correction | `direct` | Read the corrected message on the affected screen. |
| Retrying an uncertain payment | `formal` with `prior_review=true` | Check the provider's receipt before allowing another charge. |

Both commands return `taskRoutePersisted=false`. The flags describe facts you supply. A route grants no authority to write. See the [worked example](EXAMPLES.md) for the failure cases and a plan you can register.

<details>
<summary>Register the formal example in a disposable project</summary>

Only continue with permission to write to the project ledger. Use a task branch in a [registered project](kit/docs/setup.md), an unused ID, a local `main` branch and a reviewed scope in `plan.md`. Run these commands with the verified preview CLI.

```sh
dn route --task "Retry checkout after a timeout" --core-product \
  --task-id T1 --plan-file plan.md --target-ref refs/heads/main
dn handoff --task T1 --brief
```

Check that the saved plan matches and the next step is independent prior review. Follow the [review walkthrough](kit/docs/workflow.md#formal-example-with-local-delivery).

</details>

## Where to make a change

| Goal | Entry point |
| --- | --- |
| Adopt DevNorm in a project | [Setup guide](kit/docs/setup.md) · [Adoption template](templates/adoption.md) |
| Change a rule or its explanation | [Core rules](spec/DevNormSpec/Rules.lean) · [Standard chapters](standard/README.md) |
| Work on the CLI or test protection | [Commands](src/dn/) · [Test guard](src/guard/) · [Architecture](docs/architecture/design-and-verification.md) |
| Edit skills, user guides or host integrations | [Distribution sources](kit/README.md) · [Builder](src/kit/build.ts) |
| Check a contribution | [Local checks](CONTRIBUTING.md#checks) · [Evaluation examples](evals/first/README.md) |

[Help and issues](SUPPORT.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
