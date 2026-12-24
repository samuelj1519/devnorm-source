# Local feedback triage

`dn health feedback` stays strictly read-only and offline: it writes an unredacted blank draft to stdout and never uploads or writes to disk. For maintaining `devnorm-source` across local projects without polluting a public repository, keep raw observations in a local external inbox outside every Git checkout.

Default directory: `~/.local/state/devnorm/feedback/` (aligned with the default external ledger directory). Override it with `--dir` or `DEVNORM_FEEDBACK_DIR`. Writes inside any Git repository and symlinked directories or files are rejected.

## 1. Save a draft from a local project

Pipe `dn health feedback` (Markdown or `--format json`) into `feedback save`, or pass `--file <draft>`. Add a local-only `--project` alias so cross-project evidence can be counted without committing private names into `devnorm-source`.

```sh
dn health feedback --format json |
  bun --cwd /path/to/devnorm-source run feedback save \
    --project shop-app \
    --slug health-exit-code \
    --topic health-status \
    --title "Dashboard treated exit 0 partial health run as green" \
    --observed "Exit code 0 with status=partial displayed green" \
    --expected "Only status=passed displays green" \
    --proposal "Clarify status consumption in docs/health.md"
```

Saved entries live as `YYYY-MM-DD-<project>-<slug>.md` with mode `0600` inside a `0700` directory. Duplicate IDs are rejected; colliding filenames for distinct IDs receive a short ID suffix.

### Optional local command

To avoid repeating `bun --cwd ... run feedback`, install a thin wrapper on your `PATH` (for example `~/.local/bin/dn-feedback`, mode `0755`) without changing the public Kit:

```sh
#!/bin/sh
set -eu
BUN="${BUN:-$(command -v bun)}"
exec "$BUN" --no-install /path/to/devnorm-source/scripts/maintainers/feedback.ts "$@"
```

Avoid `cd` inside the wrapper so relative `--file` and `--dir` paths continue to resolve from the caller's working directory.

## 2. List and analyze recent feedback

Review active entries from `devnorm-source`:

```sh
bun run feedback list --active
bun run feedback analyze --active
```

Filter further with `--status`, `--type`, `--project`, `--topic`, or `--since YYYY-MM-DD`. Pass `--format json` for structured output.

Each topic cluster gets a triage recommendation aligned with the [evaluation rule](../../standard/3-quality.md#34-evaluate-changes-to-the-standard):

| Recommendation | Meaning |
| --- | --- |
| `fix-defect` | At least one active entry is a `defect` or `blocking: true`. Investigate and fix directly. |
| `promote-general` | Active `practice` entries come from at least **two distinct projects**. Candidate for a shared rule or documentation update in `devnorm-source`. |
| `keep-watching` | Active `practice` entries come from a single project. Keep as a local trial until independent evidence arrives. |
| `closed` | All matched entries are `adopted` or `dismissed`. |

Malformed `.md` files are listed under `Invalid files` without aborting `list` or `analyze`.

## 3. Update status and local notes

Track triage decisions by full ID or unambiguous prefix. Each update increments `revision`, updates `updatedAt`, and preserves `id`, `createdAt`, `project`, and filename.

```sh
bun run feedback update --id <id-or-prefix> \
  --status watching \
  --append-note "Re-check after next release"
```

When a change lands or an item is declined, mark it `adopted` or `dismissed` and record `--issue-url` if applicable.

## 4. Export a redacted public draft

Before opening a public issue in `devnorm-source`, export only the public `dn health feedback` fields. Local-only metadata (`project`, `status`, `topic`, `title`, `createdAt`, `updatedAt`, `issueUrl`, `localNotes`, and file path) is stripped.

```sh
bun run feedback export --id <id-or-prefix> --format md
```

Replace any private text in the prose fields with a synthetic example and confirm the exact outgoing text before publishing.

---

[Documentation](../README.md) · [Releasing](releasing.md) · [Contributing](../../CONTRIBUTING.md)
