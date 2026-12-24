import type { ParserOptions } from "prettier";
import { parsers } from "prettier/plugins/babel";
import { isTestFile, JS_FILE } from "./discovery.ts";
import {
  getAddedLines,
  hasInlineIgnore,
  isBinaryOrTooLarge,
} from "./secrets-scope.ts";

export type AntiPatternRuleId =
  "assertionless-test" | "tautological-or-mock-only-test" | "silent-catch";

export type FindingSeverity = "warning" | "error";

export interface AntiPatternFinding {
  rule: AntiPatternRuleId;
  severity: FindingSeverity;
  file: string;
  line: number;
  detail: string;
}

export interface AntiPatternOptions {
  severity?: FindingSeverity | undefined; // default "warning"
}

export interface DiffSnapshot {
  file: string;
  status: string;
  before: string | null;
  after: string | null;
}

interface Node {
  type: string;
  loc?: {
    start: { line: number; column: number };
    end: { line: number; column: number };
  };
  start?: number;
  end?: number;
  [key: string]: unknown;
}

function isNode(value: unknown): value is Node {
  return (
    !!value &&
    typeof value === "object" &&
    "type" in value &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function children(value: unknown): Node[] {
  return Array.isArray(value)
    ? value.filter(isNode)
    : isNode(value)
      ? [value]
      : [];
}

const IGNORED_KEYS = new Set([
  "start",
  "end",
  "loc",
  "range",
  "comments",
  "tokens",
  "extra",
  "typeAnnotation",
  "typeParameters",
  "typeArguments",
  "returnType",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "__contentEnd",
]);

const WRAPPER_TYPES = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "TypeCastExpression",
]);

function unwrap(expr: unknown): Node | undefined {
  while (isNode(expr) && WRAPPER_TYPES.has(expr.type)) {
    expr = expr.expression;
  }
  return isNode(expr) ? expr : undefined;
}

function isCall(node: Node): boolean {
  return (
    node.type === "CallExpression" || node.type === "OptionalCallExpression"
  );
}

function isMember(node: Node): boolean {
  return (
    node.type === "MemberExpression" || node.type === "OptionalMemberExpression"
  );
}

function isFunctionNode(node: Node): boolean {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  );
}

function memberKey(node: Node): string {
  const prop = unwrap(node.property);
  if (!prop) return "";
  if (!node.computed && prop.type === "Identifier") return String(prop.name);
  if (prop.type === "StringLiteral") return String(prop.value);
  return "";
}

const TEST_FRAMEWORK_MODULES = new Set([
  "bun:test",
  "vitest",
  "@jest/globals",
  "node:test",
  "mocha",
  "ava",
  "tape",
  "playwright",
  "@playwright/test",
  "uvu",
  "tap",
]);

const ASSERT_FRAMEWORK_MODULES = new Set([
  "node:assert",
  "node:assert/strict",
  "assert",
  "assert/strict",
  "chai",
  "power-assert",
]);

const TEST_CASE_NAMES = new Set(["test", "it", "specify"]);
const SUITE_NAMES = new Set(["describe", "suite", "context"]);
const SKIPPED_TOP_LEVEL = new Set(["xit", "xtest", "xdescribe"]);
const SKIP_CHAIN_PROPS = new Set([
  "skip",
  "todo",
  "skipIf",
  "todoIf",
  "skipif",
]);
const ASSERT_ROOT_NAMES = new Set([
  "expect",
  "expectTypeOf",
  "assert",
  "Assert",
  "assertEquals",
  "assertStrictEquals",
  "assertThrows",
  "assertRejects",
  "assertEqual",
  "assertNotEqual",
  "strictEqual",
  "deepStrictEqual",
]);
const NODE_ASSERT_METHODS = new Set([
  "equal",
  "notEqual",
  "strictEqual",
  "notStrictEqual",
  "deepEqual",
  "notDeepEqual",
  "deepStrictEqual",
  "notDeepStrictEqual",
  "ok",
  "fail",
  "throws",
  "doesNotThrow",
  "rejects",
  "doesNotReject",
  "match",
  "doesNotMatch",
  "ifError",
]);
const CONTEXT_ASSERT_METHODS = new Set([
  "assert",
  "is",
  "not",
  "deepEqual",
  "notDeepEqual",
  "true",
  "false",
  "truthy",
  "falsy",
  "throws",
  "throwsAsync",
  "notThrows",
  "notThrowsAsync",
  "ok",
  "notOk",
  "equal",
  "same",
  "fail",
]);
const MOCK_MATCHERS = new Set([
  "toHaveBeenCalled",
  "toHaveBeenCalledTimes",
  "toHaveBeenCalledWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
  "toHaveReturned",
  "toHaveReturnedTimes",
  "toHaveReturnedWith",
  "toHaveLastReturnedWith",
  "toHaveNthReturnedWith",
  "toBeCalled",
  "toBeCalledTimes",
  "toBeCalledWith",
  "lastCalledWith",
  "nthCalledWith",
  "toReturn",
  "toReturnTimes",
  "toReturnWith",
  "lastReturnedWith",
  "nthReturnedWith",
]);
const EQUALITY_MATCHERS = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toMatchObject",
  "toBeCloseTo",
]);
const NODE_EQUALITY_METHODS = new Set([
  "equal",
  "strictEqual",
  "deepEqual",
  "deepStrictEqual",
]);

interface Aliases {
  testNames: Set<string>;
  suiteNames: Set<string>;
  expectNames: Set<string>;
  assertReceivers: Set<string>;
  namedAssertFns: Set<string>;
  testNamespaces: Set<string>;
}

function collectAliases(program: Node): Aliases {
  const aliases: Aliases = {
    testNames: new Set(TEST_CASE_NAMES),
    suiteNames: new Set(SUITE_NAMES),
    expectNames: new Set(["expect", "expectTypeOf"]),
    assertReceivers: new Set(["assert", "Assert"]),
    namedAssertFns: new Set([
      "assertEquals",
      "assertStrictEquals",
      "assertThrows",
      "assertRejects",
      "assertEqual",
      "assertNotEqual",
      "strictEqual",
      "deepStrictEqual",
    ]),
    testNamespaces: new Set(),
  };

  for (const stmt of children(program.body)) {
    if (
      stmt.type !== "ImportDeclaration" ||
      stmt.importKind === "type" ||
      !isNode(stmt.source)
    ) {
      continue;
    }
    const mod = String(stmt.source.value);
    const isTestMod = TEST_FRAMEWORK_MODULES.has(mod);
    const isAssertMod = ASSERT_FRAMEWORK_MODULES.has(mod);
    if (!isTestMod && !isAssertMod) continue;

    for (const spec of children(stmt.specifiers)) {
      if (spec.importKind === "type" || !isNode(spec.local)) continue;
      const local = String(spec.local.name);
      if (spec.type === "ImportNamespaceSpecifier") {
        if (isTestMod) aliases.testNamespaces.add(local);
        if (isAssertMod) aliases.assertReceivers.add(local);
        continue;
      }
      if (spec.type === "ImportDefaultSpecifier") {
        if (isTestMod) aliases.testNames.add(local);
        if (isAssertMod) aliases.assertReceivers.add(local);
        continue;
      }
      if (spec.type === "ImportSpecifier" && isNode(spec.imported)) {
        const imported = String(spec.imported.name ?? spec.imported.value);
        if (isTestMod) {
          if (TEST_CASE_NAMES.has(imported)) aliases.testNames.add(local);
          if (SUITE_NAMES.has(imported)) aliases.suiteNames.add(local);
          if (imported === "expect" || imported === "expectTypeOf") {
            aliases.expectNames.add(local);
          }
          if (imported === "assert") aliases.assertReceivers.add(local);
        }
        if (isAssertMod) {
          if (
            imported === "strict" ||
            imported === "assert" ||
            imported === "default"
          ) {
            aliases.assertReceivers.add(local);
          }
          if (NODE_ASSERT_METHODS.has(imported)) {
            aliases.namedAssertFns.add(local);
          }
        }
      }
    }
  }
  return aliases;
}

function parseJs(source: string, file: string): Node | null {
  try {
    const parser = /\.[cm]?tsx?$/i.test(file) ? "babel-ts" : "babel";
    const tree: unknown = parsers[parser].parse(source, {
      parser,
      filepath: file,
      originalText: source,
    } as ParserOptions);
    if (
      !isNode(tree) ||
      !isNode(tree.program) ||
      tree.program.type !== "Program"
    ) {
      return null;
    }
    if (Array.isArray(tree.errors) && tree.errors.length > 0) return null;
    return tree.program;
  } catch {
    return null;
  }
}

function walkAll(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (const key in node) {
    if (IGNORED_KEYS.has(key)) continue;
    const value = node[key];
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) walkAll(item, visit);
      }
    } else if (isNode(value)) {
      walkAll(value, visit);
    }
  }
}

function nodeLine(node: Node): number {
  return node.loc?.start.line ?? 1;
}

function nodeEndLine(node: Node): number {
  return node.loc?.end.line ?? nodeLine(node);
}

function literalValue(
  node: Node | undefined,
): { ok: true; value: unknown } | { ok: false } {
  const n = unwrap(node);
  if (!n) return { ok: false };
  if (
    n.type === "StringLiteral" ||
    n.type === "NumericLiteral" ||
    n.type === "BooleanLiteral"
  ) {
    return { ok: true, value: n.value };
  }
  if (n.type === "NullLiteral") return { ok: true, value: null };
  if (n.type === "Identifier" && n.name === "undefined") {
    return { ok: true, value: undefined };
  }
  if (n.type === "BigIntLiteral")
    return { ok: true, value: `bigint:${String(n.value)}` };
  if (
    n.type === "UnaryExpression" &&
    (n.operator === "-" || n.operator === "+") &&
    isNode(n.argument) &&
    n.argument.type === "NumericLiteral"
  ) {
    const num = Number(n.argument.value);
    return { ok: true, value: n.operator === "-" ? -num : num };
  }
  if (
    n.type === "TemplateLiteral" &&
    children(n.expressions).length === 0 &&
    children(n.quasis).length === 1
  ) {
    const cooked = (
      children(n.quasis)[0]?.value as { cooked?: string } | undefined
    )?.cooked;
    if (cooked !== undefined) return { ok: true, value: cooked };
  }
  return { ok: false };
}

function isPureExpression(node: Node | undefined): boolean {
  const n = unwrap(node);
  if (!n) return false;
  if (literalValue(n).ok) return true;
  if (n.type === "Identifier") return true;
  if (n.type === "ThisExpression") return true;
  if (isMember(n)) {
    return (
      isPureExpression(n.object as Node) &&
      (!n.computed || isPureExpression(n.property as Node))
    );
  }
  return false;
}

function pureExprSignature(node: Node | undefined): string | null {
  const n = unwrap(node);
  if (!n || !isPureExpression(n)) return null;
  const lit = literalValue(n);
  if (lit.ok) {
    if (lit.value === undefined) return "lit:undefined";
    return `lit:${typeof lit.value}:${String(lit.value)}`;
  }
  if (n.type === "Identifier") return `id:${String(n.name)}`;
  if (n.type === "ThisExpression") return "this";
  if (isMember(n)) {
    const obj = pureExprSignature(n.object as Node);
    if (!obj) return null;
    if (n.computed) {
      const prop = pureExprSignature(n.property as Node);
      return prop ? `${obj}[${prop}]` : null;
    }
    return `${obj}.${memberKey(n)}`;
  }
  return null;
}

function isSamePureExpr(a: Node | undefined, b: Node | undefined): boolean {
  const sa = pureExprSignature(a);
  const sb = pureExprSignature(b);
  return sa !== null && sa === sb;
}

function isDirectTestFileName(file: string): boolean {
  const normalized = file.replace(/\\/g, "/");
  return /[._](test|spec)\.[cm]?[jt]sx?$/i.test(normalized);
}

interface UnwrappedChain {
  rootName: string | null;
  props: string[];
  isFactoryCall: boolean;
  hasSkipProp: boolean;
}

function inspectTestCallee(calleeNode: unknown): UnwrappedChain {
  const props: string[] = [];
  let isFactoryCall = false;
  let cur = unwrap(calleeNode);
  while (cur) {
    if (isMember(cur)) {
      const key = memberKey(cur);
      if (key) props.unshift(key);
      cur = unwrap(cur.object);
      continue;
    }
    if (isCall(cur)) {
      // Handle test.each(rows)(title, fn) or test.skipIf(cond)(title, fn)
      isFactoryCall = true;
      cur = unwrap(cur.callee);
      continue;
    }
    if (cur.type === "TaggedTemplateExpression") {
      isFactoryCall = true;
      cur = unwrap(cur.tag);
      continue;
    }
    if (cur.type === "Identifier") {
      return {
        rootName: String(cur.name),
        props,
        isFactoryCall,
        hasSkipProp: props.some((p) => SKIP_CHAIN_PROPS.has(p)),
      };
    }
    break;
  }
  return { rootName: null, props, isFactoryCall, hasSkipProp: false };
}

function hasSkipOption(args: Node[]): boolean {
  for (const arg of args) {
    const obj = unwrap(arg);
    if (obj?.type !== "ObjectExpression") continue;
    for (const prop of children(obj.properties)) {
      if (prop.type !== "ObjectProperty") continue;
      const key = isNode(prop.key)
        ? String(prop.key.name ?? prop.key.value ?? "")
        : "";
      if (key !== "skip" && key !== "todo") continue;
      const val = unwrap(prop.value);
      if (val?.type === "BooleanLiteral" && val.value === true) return true;
    }
  }
  return false;
}

function findTestCallback(
  args: Node[],
  helperMap: Map<string, Node>,
): Node | undefined {
  for (const raw of args.slice(1)) {
    const arg = unwrap(raw);
    if (!arg) continue;
    if (isFunctionNode(arg)) return arg;
    if (arg.type === "Identifier") {
      const resolved = helperMap.get(String(arg.name));
      if (resolved) return resolved;
    }
  }
  return undefined;
}

function titleOf(args: Node[]): string | null {
  const first = unwrap(args[0]);
  if (!first) return null;
  if (first.type === "StringLiteral") return String(first.value);
  if (
    first.type === "TemplateLiteral" &&
    children(first.expressions).length === 0 &&
    children(first.quasis).length === 1
  ) {
    return (
      (children(first.quasis)[0]?.value as { cooked?: string } | undefined)
        ?.cooked ?? null
    );
  }
  return null;
}

interface AssertionInfo {
  line: number;
  kind: "mock" | "value";
  tautologyReason: string | null;
}

function inspectExpectCall(
  call: Node,
  chain: { negated: boolean; matcher: string | null; args: Node[] },
): AssertionInfo {
  const line = nodeLine(call);
  const matcher = chain.matcher;
  const expectArgs = children(call.arguments);
  const actual = unwrap(expectArgs[0]);
  const expected = unwrap(chain.args[0]);

  if (matcher && MOCK_MATCHERS.has(matcher)) {
    return { line, kind: "mock", tautologyReason: null };
  }

  let tautologyReason: string | null = null;
  if (matcher && EQUALITY_MATCHERS.has(matcher)) {
    const aLit = literalValue(actual);
    const eLit = literalValue(expected);
    if (!chain.negated) {
      if (aLit.ok && eLit.ok && Object.is(aLit.value, eLit.value)) {
        tautologyReason = `Tautological literal assertion: expect(${String(aLit.value)}).${matcher}(${String(eLit.value)}).`;
      } else if (isSamePureExpr(actual, expected)) {
        tautologyReason = `Tautological self-comparison assertion with .${matcher}(...).`;
      }
    } else if (aLit.ok && eLit.ok && !Object.is(aLit.value, eLit.value)) {
      tautologyReason = `Tautological negated literal assertion: expect(${String(aLit.value)}).not.${matcher}(${String(eLit.value)}).`;
    }
  } else if (matcher === "toBeTruthy") {
    const aLit = literalValue(actual);
    if (!chain.negated && aLit.ok && Boolean(aLit.value)) {
      tautologyReason = `Tautological assertion: expect(${String(aLit.value)}).toBeTruthy().`;
    } else if (chain.negated && aLit.ok && !Boolean(aLit.value)) {
      tautologyReason = `Tautological assertion: expect(${String(aLit.value)}).not.toBeTruthy().`;
    }
  } else if (matcher === "toBeFalsy") {
    const aLit = literalValue(actual);
    if (!chain.negated && aLit.ok && !Boolean(aLit.value)) {
      tautologyReason = `Tautological assertion: expect(${String(aLit.value)}).toBeFalsy().`;
    } else if (chain.negated && aLit.ok && Boolean(aLit.value)) {
      tautologyReason = `Tautological assertion: expect(${String(aLit.value)}).not.toBeFalsy().`;
    }
  } else if (matcher === "toBeNull") {
    const aLit = literalValue(actual);
    if (!chain.negated && aLit.ok && aLit.value === null) {
      tautologyReason = "Tautological assertion: expect(null).toBeNull().";
    }
  } else if (matcher === "toBeUndefined") {
    const aLit = literalValue(actual);
    if (!chain.negated && aLit.ok && aLit.value === undefined) {
      tautologyReason =
        "Tautological assertion: expect(undefined).toBeUndefined().";
    }
  } else if (matcher === "toBeDefined") {
    const aLit = literalValue(actual);
    if (!chain.negated && aLit.ok && aLit.value !== undefined) {
      tautologyReason = `Tautological assertion: expect(${String(aLit.value)}).toBeDefined().`;
    }
  }

  return { line, kind: "value", tautologyReason };
}

function inspectAssertCall(call: Node, method: string | null): AssertionInfo {
  const line = nodeLine(call);
  const args = children(call.arguments);
  let tautologyReason: string | null = null;
  if (!method || method === "ok") {
    const firstLit = literalValue(args[0]);
    if (firstLit.ok && Boolean(firstLit.value)) {
      tautologyReason = `Tautological assertion: assert${method ? `.${method}` : ""}(${String(firstLit.value)}).`;
    }
  } else if (NODE_EQUALITY_METHODS.has(method)) {
    const aLit = literalValue(args[0]);
    const bLit = literalValue(args[1]);
    if (aLit.ok && bLit.ok && Object.is(aLit.value, bLit.value)) {
      tautologyReason = `Tautological literal assertion: assert.${method}(${String(aLit.value)}, ${String(bLit.value)}).`;
    } else if (isSamePureExpr(args[0], args[1])) {
      tautologyReason = `Tautological self-comparison assertion: assert.${method}(...).`;
    }
  }
  return { line, kind: "value", tautologyReason };
}

interface TestCaseInfo {
  key: string;
  name: string;
  line: number;
  endLine: number;
  skipped: boolean;
  assertions: AssertionInfo[];
  calledHelpers: Set<string>;
}

function collectLocalHelpers(program: Node): Map<string, Node> {
  const helpers = new Map<string, Node>();
  for (const stmt of children(program.body)) {
    if (stmt.type === "FunctionDeclaration" && isNode(stmt.id)) {
      helpers.set(String(stmt.id.name), stmt);
    } else if (stmt.type === "VariableDeclaration") {
      for (const decl of children(stmt.declarations)) {
        const init = unwrap(decl.init);
        if (
          isNode(decl.id) &&
          decl.id.type === "Identifier" &&
          init &&
          isFunctionNode(init)
        ) {
          helpers.set(String(decl.id.name), init);
        }
      }
    }
  }
  return helpers;
}

function collectAssertionsInNode(
  root: Node,
  aliases: Aliases,
  stopAtNestedTests: boolean,
): { assertions: AssertionInfo[]; calledHelpers: Set<string> } {
  const assertions: AssertionInfo[] = [];
  const calledHelpers = new Set<string>();
  const matchedExpectCalls = new WeakSet<Node>();

  function visit(node: Node): void {
    // Handle `expect(...)[.not|.resolves|.rejects].matcher(...)`
    if (isCall(node)) {
      const callee = unwrap(node.callee);
      if (callee && isMember(callee)) {
        // Walk back through chained property accesses to see if root is expect(...)
        let cur: Node | undefined = unwrap(callee.object);
        let negated = false;
        while (cur) {
          if (isMember(cur)) {
            if (memberKey(cur) === "not") negated = !negated;
            cur = unwrap(cur.object);
            continue;
          }
          break;
        }
        if (
          cur &&
          isCall(cur) &&
          unwrap(cur.callee)?.type === "Identifier" &&
          aliases.expectNames.has(String(unwrap(cur.callee)!.name))
        ) {
          matchedExpectCalls.add(cur);
          const matcher = memberKey(callee);
          assertions.push(
            inspectExpectCall(cur, {
              negated,
              matcher,
              args: children(node.arguments),
            }),
          );
          // Do not double-count `cur`, still scan args for nested calls
          for (const arg of children(cur.arguments)) visit(arg);
          for (const arg of children(node.arguments)) visit(arg);
          return;
        }
      }

      // Stop descending into nested test/describe callbacks when measuring an outer test
      if (stopAtNestedTests) {
        const info = inspectTestCallee(node.callee);
        const isNested =
          info.rootName !== null &&
          (SKIPPED_TOP_LEVEL.has(info.rootName) ||
            aliases.testNames.has(info.rootName) ||
            aliases.suiteNames.has(info.rootName) ||
            aliases.testNamespaces.has(info.rootName));
        if (isNested && node !== root) return;
      }

      // Direct `expect(...)` without matcher (e.g. passed or awaited standalone)
      if (callee?.type === "Identifier") {
        const name = String(callee.name);
        if (aliases.expectNames.has(name) && !matchedExpectCalls.has(node)) {
          assertions.push(
            inspectExpectCall(node, {
              negated: false,
              matcher: null,
              args: [],
            }),
          );
        } else if (
          aliases.assertReceivers.has(name) ||
          aliases.namedAssertFns.has(name) ||
          ASSERT_ROOT_NAMES.has(name)
        ) {
          assertions.push(inspectAssertCall(node, null));
        } else {
          calledHelpers.add(name);
        }
      } else if (callee && isMember(callee)) {
        const obj = unwrap(callee.object);
        const method = memberKey(callee);
        if (
          obj?.type === "Identifier" &&
          aliases.assertReceivers.has(String(obj.name)) &&
          (NODE_ASSERT_METHODS.has(method) || method === "assert")
        ) {
          assertions.push(inspectAssertCall(node, method));
        } else if (
          obj?.type === "Identifier" &&
          String(obj.name) === "t" &&
          CONTEXT_ASSERT_METHODS.has(method)
        ) {
          assertions.push(inspectAssertCall(node, method));
        }
      }
    }

    for (const key in node) {
      if (IGNORED_KEYS.has(key)) continue;
      const value = node[key];
      if (!value || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) visit(item);
        }
      } else if (isNode(value)) {
        visit(value);
      }
    }
  }

  visit(root);
  return { assertions, calledHelpers };
}

function resolveHelperAssertions(
  direct: { assertions: AssertionInfo[]; calledHelpers: Set<string> },
  helperMap: Map<string, Node>,
  aliases: Aliases,
): AssertionInfo[] {
  const all = [...direct.assertions];
  const visited = new Set<string>();
  const queue = [...direct.calledHelpers];
  while (queue.length > 0) {
    const name = queue.shift()!;
    if (visited.has(name)) continue;
    visited.add(name);
    const fn = helperMap.get(name);
    if (!fn) continue;
    const sub = collectAssertionsInNode(fn, aliases, false);
    all.push(...sub.assertions);
    for (const next of sub.calledHelpers) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return all;
}

function extractTestCases(program: Node, aliases: Aliases): TestCaseInfo[] {
  const cases: TestCaseInfo[] = [];
  const helperMap = collectLocalHelpers(program);
  const visitingSuites = new WeakSet<Node>();

  function walk(node: Node, suitePath: string[]): void {
    if (isCall(node)) {
      const chain = inspectTestCallee(node.callee);
      const args = children(node.arguments);
      const root = chain.rootName;

      const isNamespaceSuite =
        root !== null &&
        aliases.testNamespaces.has(root) &&
        chain.props.length > 0 &&
        SUITE_NAMES.has(chain.props[0]!);
      const isNamespaceTest =
        root !== null &&
        aliases.testNamespaces.has(root) &&
        chain.props.length > 0 &&
        TEST_CASE_NAMES.has(chain.props[0]!);

      const isSuite =
        root !== null &&
        (aliases.suiteNames.has(root) ||
          root === "xdescribe" ||
          isNamespaceSuite);
      const isTest =
        !isSuite &&
        root !== null &&
        (aliases.testNames.has(root) ||
          root === "xit" ||
          root === "xtest" ||
          isNamespaceTest);

      if (isSuite) {
        const title = titleOf(args) ?? "<dynamic suite>";
        const callback = findTestCallback(args, helperMap);
        if (callback && !visitingSuites.has(callback)) {
          visitingSuites.add(callback);
          walk(callback, [...suitePath, title]);
          visitingSuites.delete(callback);
          return;
        }
      }

      if (isTest) {
        const title = titleOf(args) ?? "<dynamic>";
        const key = [...suitePath, title].join(" / ");
        const skipped =
          (root !== null && SKIPPED_TOP_LEVEL.has(root)) ||
          chain.hasSkipProp ||
          hasSkipOption(args);
        const callback = findTestCallback(args, helperMap);
        const direct = callback
          ? collectAssertionsInNode(callback, aliases, true)
          : { assertions: [], calledHelpers: new Set<string>() };
        const assertions = skipped
          ? direct.assertions
          : resolveHelperAssertions(direct, helperMap, aliases);

        cases.push({
          key,
          name: title,
          line: nodeLine(node),
          endLine: nodeEndLine(node),
          skipped,
          assertions,
          calledHelpers: direct.calledHelpers,
        });
        return;
      }
    }

    for (const key in node) {
      if (IGNORED_KEYS.has(key)) continue;
      const value = node[key];
      if (!value || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (isNode(item)) walk(item, suitePath);
        }
      } else if (isNode(value)) {
        walk(value, suitePath);
      }
    }
  }

  walk(program, []);
  return cases;
}

function normalizeCodeFragment(source: string): string {
  return source
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, "");
}

function sliceNodeText(source: string, node: Node | undefined): string {
  if (!node || typeof node.start !== "number" || typeof node.end !== "number") {
    return "";
  }
  return source.slice(node.start, node.end);
}

interface EmptyCatchInfo {
  line: number;
  endLine: number;
  trySig: string;
}

function findEmptyCatches(program: Node, source: string): EmptyCatchInfo[] {
  const catches: EmptyCatchInfo[] = [];
  walkAll(program, (node) => {
    if (node.type !== "TryStatement") return;
    const handler = unwrap(node.handler);
    if (!handler || handler.type !== "CatchClause") return;
    const body = unwrap(handler.body);
    if (!body || body.type !== "BlockStatement") return;
    if (children(body.body).length !== 0) return;
    catches.push({
      line: nodeLine(handler),
      endLine: nodeEndLine(handler),
      trySig: normalizeCodeFragment(sliceNodeText(source, unwrap(node.block))),
    });
  });
  return catches;
}

function hasAnyAddedLineInRange(
  addedLines: ReadonlySet<number>,
  startLine: number,
  endLine: number,
): boolean {
  for (let l = startLine; l <= endLine; l++) {
    if (addedLines.has(l)) return true;
  }
  return false;
}

export function detectAiAntiPatterns(
  pairs: ReadonlyArray<DiffSnapshot>,
  opts?: AntiPatternOptions,
): AntiPatternFinding[] {
  const severity: FindingSeverity = opts?.severity ?? "warning";
  const findings: AntiPatternFinding[] = [];

  for (const pair of pairs) {
    if (pair.status.startsWith("D") || pair.after === null) continue;
    if (!JS_FILE.test(pair.file)) continue;
    if (isBinaryOrTooLarge(pair.after)) continue;

    const afterProgram = parseJs(pair.after, pair.file);
    if (!afterProgram) continue;

    const beforeText =
      pair.before !== null && !isBinaryOrTooLarge(pair.before)
        ? pair.before
        : null;
    const beforeProgram =
      beforeText !== null ? parseJs(beforeText, pair.file) : null;

    const allLines = pair.after.split("\n").map((l) => l.replace(/\r$/, ""));
    const addedList = getAddedLines(beforeText, pair.after);
    const addedLineNums = new Set(addedList.map((a) => a.line));

    // 1. Silent empty catch blocks in changed JS/TS production source files
    if (!isTestFile(pair.file)) {
      const beforeCatchCounts = new Map<string, number>();
      if (beforeProgram && beforeText !== null) {
        for (const c of findEmptyCatches(beforeProgram, beforeText)) {
          beforeCatchCounts.set(
            c.trySig,
            (beforeCatchCounts.get(c.trySig) ?? 0) + 1,
          );
        }
      }
      const afterCatches = findEmptyCatches(afterProgram, pair.after);
      const ignoreRules = new Set(["silent-catch"]);
      for (const c of afterCatches) {
        const isModified =
          beforeText === null ||
          hasAnyAddedLineInRange(addedLineNums, c.line, c.endLine);
        if (!isModified) continue;
        // Skip pure reformat of an already-empty catch for the exact same try block
        const prevCount = beforeCatchCounts.get(c.trySig) ?? 0;
        if (prevCount > 0 && beforeText !== null) {
          beforeCatchCounts.set(c.trySig, prevCount - 1);
          continue;
        }
        if (hasInlineIgnore(allLines, c.line, ignoreRules)) continue;
        findings.push({
          rule: "silent-catch",
          severity,
          file: pair.file,
          line: c.line,
          detail:
            "Empty catch block silently swallows errors. Log, rethrow, handle explicitly, or suppress with a reasoned devnorm-ignore comment.",
        });
      }
      continue;
    }

    // 2. Test anti-patterns in JS/TS test files
    if (!isTestFile(pair.file)) continue;
    const afterAliases = collectAliases(afterProgram);
    const afterCases = extractTestCases(afterProgram, afterAliases);

    const beforeCaseKeys = new Map<string, number>();
    if (beforeProgram) {
      const beforeAliases = collectAliases(beforeProgram);
      for (const tc of extractTestCases(beforeProgram, beforeAliases)) {
        beforeCaseKeys.set(tc.key, (beforeCaseKeys.get(tc.key) ?? 0) + 1);
      }
    }

    // Newly added dedicated *.test.* / *.spec.* file with zero test cases and zero assertions
    if (
      beforeText === null &&
      afterCases.length === 0 &&
      isDirectTestFileName(pair.file)
    ) {
      const topLevelAssertions = collectAssertionsInNode(
        afterProgram,
        afterAliases,
        false,
      ).assertions;
      if (
        topLevelAssertions.length === 0 &&
        !hasInlineIgnore(allLines, 1, new Set(["assertionless-test"]))
      ) {
        findings.push({
          rule: "assertionless-test",
          severity,
          file: pair.file,
          line: 1,
          detail: "Newly added test file contains no test cases or assertions.",
        });
      }
      continue;
    }

    for (const tc of afterCases) {
      if (tc.skipped) continue;
      const priorCount = beforeCaseKeys.get(tc.key) ?? 0;
      const isNewCase = beforeText === null || priorCount === 0;
      if (priorCount > 0) beforeCaseKeys.set(tc.key, priorCount - 1);
      const isTouched =
        isNewCase || hasAnyAddedLineInRange(addedLineNums, tc.line, tc.endLine);

      // assertionless-test: only newly added test cases (or new test files)
      if (isNewCase && tc.assertions.length === 0) {
        if (
          !hasInlineIgnore(allLines, tc.line, new Set(["assertionless-test"]))
        ) {
          findings.push({
            rule: "assertionless-test",
            severity,
            file: pair.file,
            line: tc.line,
            detail: `Newly added test '${tc.name}' contains zero assertions.`,
          });
        }
        continue;
      }

      if (!isTouched || tc.assertions.length === 0) continue;

      const ignoreTaut = new Set(["tautological-or-mock-only-test"]);
      let reportedTautology = false;
      for (const a of tc.assertions) {
        if (!a.tautologyReason) continue;
        const assertionTouched = isNewCase || addedLineNums.has(a.line);
        if (!assertionTouched) continue;
        if (hasInlineIgnore(allLines, a.line, ignoreTaut)) continue;
        if (hasInlineIgnore(allLines, tc.line, ignoreTaut)) continue;
        findings.push({
          rule: "tautological-or-mock-only-test",
          severity,
          file: pair.file,
          line: a.line,
          detail: a.tautologyReason,
        });
        reportedTautology = true;
      }

      const allMockOnly = tc.assertions.every((a) => a.kind === "mock");
      if (allMockOnly && !reportedTautology) {
        if (!hasInlineIgnore(allLines, tc.line, ignoreTaut)) {
          findings.push({
            rule: "tautological-or-mock-only-test",
            severity,
            file: pair.file,
            line: tc.line,
            detail: `Test '${tc.name}' asserts only on mock/spy calls with no production value or error assertion.`,
          });
        }
      }
    }
  }

  return findings;
}
