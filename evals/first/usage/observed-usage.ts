import { spawnSync } from "node:child_process";
import { z } from "zod";
import { resolveGitBin } from "../../../src/shared/git.ts";
import { parseUniqueJson } from "../../../src/dn/plan.ts";
import { isReadOnlyTask } from "../../../src/dn/route.ts";

const manifest = ".devnorm/usage.json";
const maxBytes = 32 * 1024;
const text = z
  .string()
  .refine((s) => s.isWellFormed() && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(s));
const group = z.strictObject({
  topic: z
    .string()
    .max(64)
    .regex(/^[\p{L}\p{N}_]+(?:[ .-][\p{L}\p{N}_]+)*$/u),
  source: z
    .string()
    .max(160)
    .regex(/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/),
  oid: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  cases: z
    .array(z.tuple([text, text]))
    .min(1)
    .max(128)
    .refine(
      (rows) => new Set(rows.map(([input]) => input)).size === rows.length,
    ),
});
const groups = z.array(group).min(1).max(16);

function mentions(task: string, topic: string) {
  const left = /^\w/.test(topic) ? "(?<!\\w)" : "";
  const right = /\w$/.test(topic) ? "(?!\\w)" : "";
  return new RegExp(left + topic.replaceAll(".", "\\.") + right, "u").test(
    task,
  );
}

function sample({ topic, source, oid, cases }: z.infer<typeof group>) {
  const total = cases.length;
  cases.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const rows =
    total <= 5
      ? cases
      : Array.from(
          { length: 5 },
          (_, i) => cases[Math.round((i * (total - 1)) / 4)]!,
        );
  const observedUsage = {
    kind: "untrusted-history",
    topic,
    source,
    oid,
    total,
    cases: rows,
  };
  if (Buffer.byteLength(JSON.stringify({ observedUsage })) <= 1024)
    return observedUsage;
}

// Historical data is optional. Do not fetch missing objects, execute project
// commands, or let a malformed sample interfere with classification.
function observedUsageFor(cwd: string, task: string) {
  // Err on the side of omission for a read-only qualifier anywhere in the
  // summary. Unlike card selection, missing an optional example is harmless.
  if (
    !task.trim() ||
    isReadOnlyTask(task) ||
    /\u53ea\u8bfb|\bread[- ]?only\b/i.test(task)
  )
    return;
  const read = (...args: string[]) => {
    const r = spawnSync(
      resolveGitBin(),
      [
        "--no-lazy-fetch",
        "--no-replace-objects",
        "--literal-pathspecs",
        ...args,
      ],
      { cwd, timeout: 500, maxBuffer: maxBytes + 1024 },
    );
    if (r.status !== 0 || r.error) throw new Error("usage unavailable");
    return new TextDecoder("utf-8", { fatal: true }).decode(r.stdout);
  };
  try {
    const ls = (...paths: string[]) =>
      read("ls-tree", "--full-tree", "-lz", "HEAD", "--", manifest, ...paths);
    const entry = ls();
    const blob =
      /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t\.devnorm\/usage\.json\0$/.exec(
        entry,
      );
    if (!blob || Number(blob[2]) > maxBytes) return;
    const raw = read("cat-file", "blob", blob[1]!);
    const matches = groups
      .parse(parseUniqueJson(raw))
      .filter((g) => mentions(task, g.topic));
    if (matches.length !== 1) return;
    const selected = matches[0]!;
    // The final tree lookup must contain both the exact manifest we read and
    // its declared source. Never combine separate observations of a moving HEAD.
    const entries = ls(selected.source).split("\0");
    if (!entries.includes(entry.slice(0, -1))) return;
    const source = entries.find((e) => e.endsWith("\t" + selected.source));
    const match =
      /^(?:100(?:644|755) blob|040000 tree) ([a-f0-9]+) +(?:-|\d+)\t/.exec(
        source ?? "",
      );
    if (match?.[1] !== selected.oid) return;
    return sample(selected);
  } catch {
    return;
  }
}

// Reconstruct the retired preview from a real route receipt for offline comparisons.
export function replayUsage<
  T extends { ok: boolean; class?: string; taskRoutePersisted?: boolean },
>(receipt: T, cwd: string, task: string) {
  if (
    !receipt.ok ||
    receipt.class !== "formal" ||
    receipt.taskRoutePersisted !== false
  )
    return receipt;
  const observedUsage = observedUsageFor(cwd, task);
  return observedUsage ? { ...receipt, observedUsage } : receipt;
}
