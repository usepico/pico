import { parse } from "@babel/parser";
import {
  isReferenced,
  type MemberExpression,
  type Node,
  type TraversalAncestors,
  traverse,
} from "@babel/types";
import {
  bindings,
  describeSignal,
  firstSignal,
  markerUse,
  type Signal,
  type Source,
} from "./tier-source.ts";

const timerImports = new Set(["timers", "node:timers", "timers/promises", "node:timers/promises"]);
const timeMarkers = [
  "__tiers_sleep__",
  "__tiers_sleepSync__",
  "__tiers_setTimeout__",
  "__tiers_setInterval__",
];

// Outside `it.effect`, which runs on TestClock, an Effect runs on the real clock: @effect/vitest's
// `it.live`, `live` and a layer with `excludeTestServices: true`, effect/Effect's asynchronous
// runners, and effect/ManagedRuntime. A runner waits on real time only for an Effect that sleeps,
// delays, times out or repeats on a delaying Schedule outside the body of an `it.effect` test.
const runnerNames: ReadonlySet<string> = new Set([
  "runCallback",
  "runCallbackWith",
  "runFork",
  "runForkWith",
  "runPromise",
  "runPromiseExit",
  "runPromiseExitWith",
  "runPromiseWith",
]);
const runners: Readonly<Record<string, ReadonlySet<string>>> = { "effect/Effect": runnerNames };
const waits: Readonly<Record<string, ReadonlySet<string>>> = {
  "effect/Effect": new Set(["delay", "sleep", "timeout", "timeoutOption", "timeoutOrElse"]),
  "effect/Schedule": new Set([
    "addDelay",
    "cron",
    "duration",
    "exponential",
    "fibonacci",
    "fixed",
    "modifyDelay",
    "spaced",
    "windowed",
  ]),
};

const propertyName = (node: MemberExpression): string | undefined =>
  node.property.type === "Identifier" && !node.computed
    ? node.property.name
    : node.property.type === "StringLiteral"
      ? node.property.value
      : undefined;

const calleePath = (node: Node): readonly string[] =>
  node.type === "Identifier"
    ? [node.name]
    : node.type === "CallExpression"
      ? calleePath(node.callee)
      : node.type === "MemberExpression"
        ? [...calleePath(node.object), propertyName(node) ?? ""]
        : [];

// Babel 8 parses the type name these nodes hold as an Identifier or a MemberExpression, like a value.
const typeNameHolders: ReadonlySet<string> = new Set([
  "TSTypeParameter",
  "TSMappedType",
  "TSInterfaceHeritage",
  "TSClassImplements",
]);

type EffectUse = { live?: string; runner?: string; wait?: string };

const effectUses = new WeakMap<Source, EffectUse>();

const effectUse = (source: Source): EffectUse => {
  const cached = effectUses.get(source);
  if (cached !== undefined) return cached;
  const ast = parse(source.text, {
    sourceType: "module",
    plugins: source.path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  });
  const use: EffectUse = {};
  const vitestNamespaces = new Set<string>();
  const its = new Set<string>();
  const testers = new Set<string>();
  const namespaces = new Map<string, string>();
  const named = new Map<string, { readonly module: string; readonly name: string }>();
  for (const statement of ast.program.body) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    const module = statement.source.value;
    const values = statement.specifiers.filter(
      (specifier) => specifier.type !== "ImportSpecifier" || specifier.importKind !== "type",
    );
    if (module === "effect/ManagedRuntime" && values.length > 0) use.runner ??= module;
    for (const specifier of values) {
      const local = specifier.local.name;
      if (specifier.type === "ImportNamespaceSpecifier") {
        if (module === "@effect/vitest") vitestNamespaces.add(local);
        else namespaces.set(local, module);
      } else if (specifier.type === "ImportSpecifier") {
        const imported =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        if (module !== "@effect/vitest") named.set(local, { module, name: imported });
        else if (imported === "live") use.live ??= "imports live from @effect/vitest";
        else if (imported === "it") its.add(local);
        else if (imported === "effect") testers.add(local);
      }
    }
  }
  // @effect/vitest's layer blocks hand their tests an `it` parameter.
  const onTestClock = ([root = "", ...path]: readonly string[]): boolean =>
    testers.has(root) ||
    ((its.has(root) || root === "it" || vitestNamespaces.has(root)) && path[0] === "effect") ||
    (vitestNamespaces.has(root) && path[0] === "it" && path[1] === "effect");
  const onRealClock = (ancestors: TraversalAncestors): boolean => {
    for (const { node, key } of ancestors.toReversed()) {
      if (node.type !== "CallExpression" || key !== "arguments") continue;
      const path = calleePath(node.callee);
      if (runnerNames.has(path.at(-1) ?? "")) return true;
      if (onTestClock(path)) return false;
    }
    return true;
  };
  const note = (module: string, name: string, label: string, ancestors: TraversalAncestors) => {
    if (runners[module]?.has(name) === true) use.runner ??= label;
    if (waits[module]?.has(name) === true && onRealClock(ancestors)) use.wait ??= label;
  };
  traverse(ast.program, (node, ancestors) => {
    if (typeNameHolders.has(ancestors.at(-1)?.node.type ?? "")) return;
    if (node.type === "MemberExpression" && node.object.type === "Identifier") {
      const object = node.object.name;
      const property = propertyName(node);
      if (property === undefined) return;
      if ((its.has(object) || vitestNamespaces.has(object)) && property === "live")
        use.live ??= `uses ${object}.live from @effect/vitest`;
      const module = namespaces.get(object);
      if (module !== undefined) note(module, property, `${object}.${property}`, ancestors);
    } else if (node.type === "Identifier") {
      const imported = named.get(node.name);
      const parent = ancestors.at(-1)?.node;
      if (
        imported !== undefined &&
        parent !== undefined &&
        isReferenced(node, parent, ancestors.at(-2)?.node)
      )
        note(imported.module, imported.name, `${imported.name} from ${imported.module}`, ancestors);
    } else if (
      node.type === "ObjectProperty" &&
      node.key.type === "Identifier" &&
      node.key.name === "excludeTestServices" &&
      node.value.type === "BooleanLiteral" &&
      node.value.value
    )
      use.live ??= "runs a layer with excludeTestServices";
  });
  effectUses.set(source, use);
  return use;
};

export const realTimeUse = (source: Source): string | undefined => {
  const imported = source.imports.find((specifier) => timerImports.has(specifier));
  if (imported !== undefined) return `imports ${imported}`;
  const fromBun = bindings(source.code).find(
    ({ module, imported }) =>
      module === "bun" && (imported === "sleep" || imported === "sleepSync"),
  );
  if (fromBun !== undefined) return `imports ${fromBun.imported} from bun`;
  return markerUse(source, timeMarkers) ?? effectUse(source).live;
};

export const effectWait = (test: string, sources: readonly Source[]): Signal | undefined => {
  const runner = firstSignal(sources, (source) => effectUse(source).runner);
  const wait = firstSignal(sources, (source) => effectUse(source).wait);
  if (runner === undefined || wait === undefined) return undefined;
  return {
    what: `uses ${describeSignal(test, runner)} and ${describeSignal(test, wait)}`,
    where: test,
  };
};
