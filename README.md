# DevNorm source

[![Verify](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml/badge.svg)](https://github.com/samuelj1519/devnorm-source/actions/workflows/verify.yml)
[![TLA+ protocols](https://github.com/samuelj1519/devnorm-source/actions/workflows/protocols.yml/badge.svg)](https://github.com/samuelj1519/devnorm-source/actions/workflows/protocols.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

DevNorm helps coding agents decide when to request design review, protect existing tests and verify the Git changes a user receives. It includes a [development standard](standard/README.md), four agent skills and the `dn` command-line tool.

**[Install DevNorm](https://github.com/samuelj1519/devnorm#quick-start)** · [Try an example](EXAMPLES.md) · [Contribute](CONTRIBUTING.md) · [Changes](CHANGELOG.md)

This repository contains the editable sources. The [devnorm repository](https://github.com/samuelj1519/devnorm) contains the installable files generated from them. Send patches and [issues](https://github.com/samuelj1519/devnorm-source/issues/new/choose) here.

## Try it from source

Use Git and the [pinned version of Bun](.bun-version). From this checkout, build a preview in a new temporary directory. This leaves project settings and hooks alone.

```sh
bun install --frozen-lockfile
bun run check:standard
preview=$(mktemp -d)
bun run build --dirty --out "$preview"
skill="$preview/skills/devnorm"
"$skill/bin/dn" capabilities --json --expect "$skill/capabilities.json"
```

Continue only if the command exits successfully and reports `ok=true`. In the same shell, compare a small change with a change to the checkout flow.

```sh
export PATH="$skill/bin:$PATH"
command -v dn
dn route --task "Correct a typo in the checkout message" --direct --brief
dn route --brief --core-product --task "Retry checkout after a timeout"
```

| Facts you supply | Expected class | Prior review | What to check |
| --- | --- | --- | --- |
| A bounded, reversible text fix | `direct` | No | Read the message in the affected checkout screen. |
| A change to a core payment flow | `formal` | Yes | Check whether the provider accepted the original payment before allowing a retry. |

Both queries return `taskRoutePersisted=false`. The flags describe known facts. A task title alone cannot establish the risk, and a routing decision grants no permission to write.

<details>
<summary>Register the proposed checkout change</summary>

In an [initialized project](templates/adoption.md), switch to a task branch. Confirm the local target is `refs/heads/main`, choose an unused task ID and prepare `plan.md` with the expected behavior, independent check and recovery plan. Once authorized, register the plan. Add `--remote origin` if the authorized delivery includes that remote.

```sh
dn route --task "Retry checkout after a timeout" --core-product \
  --task-id T1 --plan-file plan.md --target-ref refs/heads/main
dn handoff --task T1 --brief
```

Confirm `taskRoutePersisted=true` and match the task ID, revision and plan digest. Have an independent reviewer check the plan before implementing it. See the [worked example](EXAMPLES.md) for checks that can reveal a duplicate payment.

</details>

## Find the right source

| To change | Start here |
| --- | --- |
| Engineering practices | [Standard](standard/README.md) · [Design principles](docs/architecture/direction.md) |
| Rules and routing | [Lean rules](spec/DevNormSpec/Rules.lean) · [Generated decisions](spec/generated/decision.md) |
| CLI and test protection | [Commands](src/dn/) · [Test guard](src/guard/) |
| Review, recovery and delivery | [Architecture](docs/architecture/design-and-verification.md) · [TLA+ models](spec/protocols/) |
| Skills and installation instructions | [Cards](kit/cards/) · [Explicit skills](kit/explicit/) · [Templates](kit/templates/) |
| Build and verification | [Compiler](src/kit/build.ts) · [Verification guide](CONTRIBUTING.md#checks) |

## Scope and support

DevNorm checks the facts, commands and evidence a project supplies. It cannot establish that a requirement is correct or that an external service completed a request. Use an independent observation at the real entry point.

Use synthetic examples for [bug reports and proposals](https://github.com/samuelj1519/devnorm-source/issues/new/choose). Keep credentials, private code and ledger files local. See the [security policy](SECURITY.md) for private reporting.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
