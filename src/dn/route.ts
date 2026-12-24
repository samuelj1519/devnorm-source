import { diffScope } from "../shared/git.ts";
import { getSpecIr } from "../spec/rules.ts";

const specIr = getSpecIr();

export interface RouteInput {
  task: string;
  cwd: string;
  known?: boolean | undefined;
  reversible?: boolean | undefined;
  bounded?: boolean | undefined;
  contractChange?: boolean | undefined;
  coreProduct?: boolean | undefined;
  guaranteeChange?: boolean | undefined;
  diffBase?: string | undefined;
  areas?: string[] | undefined;
  production?: boolean | undefined;
}

export interface StrictRouteInput extends RouteInput {
  direct?: boolean | undefined;
  regression?: boolean | undefined;
  failedAttempts?: number | undefined;
}

export interface RouteVerdict {
  ok: true;
  class: "direct" | "formal";
  prior_review: boolean;
  cards: string[];
  currentCards: string[];
  signals: string[];
}

export type StrictRouteResult =
  | RouteVerdict
  | {
      ok: false;
      error: "incomplete-route-facts" | "invalid-diff-base";
      missingFacts?: string[] | undefined;
      signals?: string[] | undefined;
      detail?: string | undefined;
      hint?: string | undefined;
    };

const SENSITIVE_PATH_PATTERNS: Array<{
  re: RegExp;
  signal: string;
  flag: "coreProduct" | "guaranteeChange" | "contractChange";
}> = [
  {
    re: /^(?:src\/)?spec\//,
    signal: "touches-spec-rules",
    flag: "guaranteeChange",
  },
  { re: /^standard\//, signal: "touches-standard", flag: "guaranteeChange" },
  {
    re: /(^|\/)(auth|permission|security|guard|policy|migration|schema)/i,
    signal: "touches-boundary-or-migration",
    flag: "guaranteeChange",
  },
  {
    re: /^(package\.json|bun\.lock|\.github\/)/,
    signal: "touches-deps-or-ci",
    flag: "contractChange",
  },
];

// Pinned keyword regexes per DevNorm 2.0 contract (#9 #2)
export const DEBUG_KEYWORDS =
  /\b(bug|fix|crash|error|fail|debug|broken)\b|(?<!non-)\bregression\b|故障|报错|缺陷|修复|失败/i;
export const INCIDENT_KEYWORDS =
  /\b(incident|outage|rollback|recovery|retry|lost\s*ack|unknown)\b|事故|回滚|恢复|重试|(?:没(?:有)?收到|未收到|丢失)回执|回执(?:丢失|未知)/i;
export const VERIFY_DESIGN_KEYWORDS =
  /\b(protocol|state\s*machine|concurren|race|migration|schema|idempoten|retry|formal|invariant|z3|tla\+?|quint|pbt|property[- ]based)\b|协议|状态机|并发|竞态|迁移|幂等|不变量/i;

const READ_ONLY_LIMIT =
  /^(?:请\s*)?只(?:读|解释|查看|阅读)|^(?:please\s+)?(?:only\s+(?:explain|read|inspect)|read[- ]only)\b/i;
const READ_ONLY_PROPERTY =
  /^(?:只读\s*(?:字段|属性|列|副本)|read[- ]only\s+(?:fields?|properties|property|columns?|replicas?)\b)/i;

export function isReadOnlyTask(summary: string | null) {
  return (summary ?? "")
    .trim()
    .split(/[。！？；，：:,.!?;\n]/)
    .some((part, index) => {
      const clause = part.trim();
      if (READ_ONLY_PROPERTY.test(clause)) return false;
      return (
        READ_ONLY_LIMIT.test(clause) ||
        (index === 0 &&
          /^(?:please\s+)?(?:explain|read|inspect)\b/i.test(clause))
      );
    });
}

function buildVerdict(opts: {
  input: StrictRouteInput;
  route: "direct" | "formal";
  needsPriorReview: boolean;
  signals: string[];
}): RouteVerdict {
  const { task, areas, production } = opts.input;
  const formal = opts.route === "formal";
  const wants = (id: string, re: RegExp) =>
    Boolean(areas?.includes(id)) || re.test(task);
  const readOnly = isReadOnlyTask(task);
  const verifyDesign =
    opts.needsPriorReview || wants("verify-design", VERIFY_DESIGN_KEYWORDS);
  const debug =
    Boolean(opts.input.regression) ||
    (opts.input.failedAttempts ?? 0) >= 2 ||
    wants("debug", DEBUG_KEYWORDS);
  const incident = wants("incident", INCIDENT_KEYWORDS);

  const cards: string[] = [];
  if (formal) cards.push("design");
  if (verifyDesign) cards.push("verify-design");
  if (!readOnly && (formal || !debug)) cards.push("implement");
  if (debug) cards.push("debug");
  if (incident) cards.push("incident");
  if (formal) cards.push("review");
  if (formal || production) cards.push("deliver");

  const dedupedCards = [...new Set(cards)];
  const currentCards = formal
    ? [
        ...new Set([
          "design",
          ...(verifyDesign ? ["verify-design"] : []),
          ...(debug ? ["debug"] : []),
          ...(incident ? ["incident"] : []),
        ]),
      ]
    : dedupedCards;

  return {
    ok: true,
    class: opts.route,
    prior_review: opts.needsPriorReview,
    cards: dedupedCards,
    currentCards,
    signals: opts.signals,
  };
}

/**
 * Pure stateless fail-closed CLI routing over the 64-row reference route table.
 */
export function evaluateRouteStrict(
  input: StrictRouteInput,
): StrictRouteResult {
  const signals: string[] = [];
  let known = input.direct ? (input.known ?? true) : input.known;
  const reversible = input.direct
    ? (input.reversible ?? true)
    : input.reversible;
  let bounded = input.direct ? (input.bounded ?? true) : input.bounded;
  let contractChange = input.direct
    ? (input.contractChange ?? false)
    : input.contractChange;
  let coreProduct = input.direct
    ? (input.coreProduct ?? false)
    : input.coreProduct;
  let guaranteeChange = input.direct
    ? (input.guaranteeChange ?? false)
    : input.guaranteeChange;

  if (input.regression) {
    signals.push("confirmed-regression");
  }
  const failed = input.failedAttempts ?? 0;
  if (failed >= 2) {
    known = false;
    signals.push(`repeated-failed-repairs:${failed}`);
  }

  if (input.diffBase) {
    const diff = diffScope(input.cwd, input.diffBase);
    if (!diff.ok) {
      return {
        ok: false,
        error: "invalid-diff-base",
        detail: diff.error || `git diff failed for ${input.diffBase}`,
      };
    }
    if (diff.count > 12) {
      bounded = false;
      signals.push(`large-diff:${diff.count}-files`);
    }
    for (const f of diff.files) {
      for (const p of SENSITIVE_PATH_PATTERNS) {
        if (p.re.test(f)) {
          signals.push(`${p.signal}:${f}`);
          if (p.flag === "coreProduct") coreProduct = true;
          if (p.flag === "guaranteeChange") guaranteeChange = true;
          if (p.flag === "contractChange") contractChange = true;
        }
      }
    }
  }

  const completions = specIr.routeTable.filter(
    (r) =>
      (known === undefined || r.known === known) &&
      (reversible === undefined || r.reversible === reversible) &&
      (bounded === undefined || r.bounded === bounded) &&
      (contractChange === undefined || r.contractChange === contractChange) &&
      (coreProduct === undefined || r.coreProduct === coreProduct) &&
      (guaranteeChange === undefined || r.guaranteeChange === guaranteeChange),
  );
  if (completions.length === 0) {
    throw new Error("Internal error: reference routeTable missing fact vector");
  }

  const routes = new Set<"direct" | "formal">(
    completions.map((r) =>
      input.regression ? "formal" : (r.route as "direct" | "formal"),
    ),
  );
  const priorReviews = new Set<boolean>(
    completions.map((r) => r.needsPriorReview),
  );

  if (routes.size === 1 && priorReviews.size === 1) {
    return buildVerdict({
      input,
      route: [...routes][0]!,
      needsPriorReview: [...priorReviews][0]!,
      signals,
    });
  }

  const missingFacts: string[] = [];
  if (known === undefined) missingFacts.push("known (--known|--unknown)");
  if (reversible === undefined)
    missingFacts.push("reversible (--reversible|--irreversible)");
  if (routes.size > 1 && bounded === undefined)
    missingFacts.push("bounded (--bounded|--unbounded)");
  if (routes.size > 1 && contractChange === undefined)
    missingFacts.push("contractChange (--contract|--no-contract)");
  if (coreProduct === undefined)
    missingFacts.push("coreProduct (--core-product|--no-core-product)");
  if (guaranteeChange === undefined)
    missingFacts.push("guaranteeChange (--guarantee|--no-guarantee)");

  return {
    ok: false,
    error: "incomplete-route-facts",
    missingFacts,
    signals,
    hint: "Check the user's actual path and constraints read-only. Supply the missing facts. Use --direct only after confirming all 6 are safe.",
  };
}

export function evaluateRoute(input: RouteInput): RouteVerdict {
  const facts = {
    ...input,
    direct: true,
    regression: false,
    failedAttempts: 0,
  };
  const verdict = evaluateRouteStrict(facts);
  if (verdict.ok) return verdict;
  if (verdict.error === "invalid-diff-base") {
    const fallback = evaluateRouteStrict({ ...facts, diffBase: undefined });
    if (fallback.ok) return fallback;
  }
  throw new Error("Internal error: expected complete route facts");
}
