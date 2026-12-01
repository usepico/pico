import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parse } from "@babel/parser";
import {
  isReferenced,
  type MemberExpression,
  type Node,
  type TraversalAncestors,
  traverse,
} from "@babel/types";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const declarationFile = ".shipyard/tests.toml";
const suiteCommand = "test:all";

// The shapes of shipyard's declaration format that this check reads; shipyard's parser validates
// the rest of the file.
type PathRule =
  | { readonly type: "and"; readonly rules: ReadonlyArray<PathRule> }
  | { readonly type: "or"; readonly rules: ReadonlyArray<PathRule> }
  | { readonly type: "not"; readonly rule: PathRule }
  | { readonly type: "glob"; readonly pattern: string };

const PathRule: Schema.Codec<PathRule> = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("and"),
    rules: Schema.Array(Schema.suspend(() => PathRule)),
  }),
  Schema.Struct({
    type: Schema.Literal("or"),
    rules: Schema.Array(Schema.suspend(() => PathRule)),
  }),
  Schema.Struct({ type: Schema.Literal("not"), rule: Schema.suspend(() => PathRule) }),
  Schema.Struct({ type: Schema.Literal("glob"), pattern: Schema.String }),
]);

const Declaration = Schema.Struct({
  components: Schema.Record(
    Schema.String,
    Schema.Union([Schema.Array(Schema.String), PathRule]),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  tests: Schema.Record(Schema.String, Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
});
export type Declaration = typeof Declaration.Type;
const decodeDeclaration = Schema.decodeUnknownSync(Declaration);

export const readDeclaration = (root: string): Declaration =>
  decodeDeclaration(Bun.TOML.parse(readFileSync(join(root, declarationFile), "utf8")));

type Entry = {
  readonly command: string;
  readonly args: readonly string[];
  readonly component: string;
};

// A [tests] entry splits on whitespace: the command name, then its arguments, as shipyard reads it.
const entries = (declaration: Declaration): readonly Entry[] =>
  Object.entries(declaration.tests).flatMap(([component, list]) =>
    list.flatMap((entry) => {
      const [command, ...args] = entry.split(/\s+/u).filter((word) => word !== "");
      return command === undefined ? [] : [{ command, args, component }];
    }),
  );

const mediumEntries = (declaration: Declaration): readonly Entry[] =>
  entries(declaration).filter((entry) => entry.component !== "*" && entry.command === suiteCommand);

type ComponentRule = Declaration["components"][string];
const isGlobList = (rule: ComponentRule): rule is ReadonlyArray<string> => Array.isArray(rule);

const globsOf = (rule: ComponentRule): readonly string[] => {
  if (isGlobList(rule)) return rule;
  switch (rule.type) {
    case "and":
    case "or":
      return rule.rules.flatMap(globsOf);
    case "not":
      return globsOf(rule.rule);
    case "glob":
      return [rule.pattern];
  }
};

const testFile = /\.test\.tsx?$/u;
const largeFile = /\.large\.test\.tsx?$/u;
const helperDir = /(?:^|\/)test\//u;

const browserImports = [
  /^@pico\/plugin-browser(?:\/|$)/u,
  /^(?:@playwright\/test|playwright(?:-core)?|puppeteer(?:-core)?|electron)(?:\/|$)/u,
];
const spawnImports = new Set([
  "child_process",
  "node:child_process",
  "effect/process/ChildProcess",
]);
const timerImports = new Set(["timers", "node:timers", "timers/promises", "node:timers/promises"]);
const bunSpawnNames = new Set(["$", "spawn", "spawnSync"]);
// The transpiler rewrites these globals where code uses them and leaves strings and comments alone.
// It applies the longer keys first, so the plain Bun marker is left only where code reads Bun itself.
const globalMarkers = {
  "Bun.spawn": "__tiers_spawn__",
  "Bun.spawnSync": "__tiers_spawnSync__",
  "Bun.$": "__tiers_shell__",
  "Bun.sleep": "__tiers_sleep__",
  "Bun.sleepSync": "__tiers_sleepSync__",
  Bun: "__tiers_bun__",
  "globalThis.Bun.spawn": "__tiers_spawn__",
  "globalThis.Bun.spawnSync": "__tiers_spawnSync__",
  "globalThis.Bun.$": "__tiers_shell__",
  "globalThis.Bun.sleep": "__tiers_sleep__",
  "globalThis.Bun.sleepSync": "__tiers_sleepSync__",
  "globalThis.Bun": "__tiers_bun__",
  setTimeout: "__tiers_setTimeout__",
  setInterval: "__tiers_setInterval__",
  "globalThis.setTimeout": "__tiers_setTimeout__",
  "globalThis.setInterval": "__tiers_setInterval__",
};
const globalNames = new Map(
  Object.entries(globalMarkers)
    .toReversed()
    .map(([name, marker]) => [marker, name]),
);
const spawnMarkers = ["__tiers_spawn__", "__tiers_spawnSync__", "__tiers_shell__"];
const timeMarkers = [
  "__tiers_sleep__",
  "__tiers_sleepSync__",
  "__tiers_setTimeout__",
  "__tiers_setInterval__",
];
const bunValue = /__tiers_bun__(?!\s*\.\s*[\w$])/u;
const launchToken =
  /google chrome|chromium|chrome-headless-shell|electron\.app|--remote-debugging-(?:port|pipe)|--headless\b/iu;

type Source = {
  readonly path: string;
  readonly text: string;
  readonly code: string;
  readonly imports: readonly string[];
};
type Signal = { readonly what: string; readonly where: string };
type Binding = { readonly module: string; readonly imported: string; readonly local: string };

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts", define: globalMarkers }),
  tsx: new Bun.Transpiler({ loader: "tsx", define: globalMarkers }),
};

const importStatement = /^import\s+([^;]+?)\s+from\s*"([^"]+)"/gmu;

const bindings = (code: string): readonly Binding[] =>
  [...code.matchAll(importStatement)].flatMap(([, clause = "", module = ""]) => {
    const named = /\{([^}]*)\}/u.exec(clause)?.[1] ?? "";
    const rest = clause.replace(/\{[^}]*\}/u, "");
    const namespace = /\*\s*as\s+([\w$]+)/u.exec(rest)?.[1];
    const fallback = /^\s*([\w$]+)/u.exec(rest)?.[1];
    return [
      ...named
        .split(",")
        .map((part) => part.trim().split(/\s+as\s+/u))
        .filter(([imported = ""]) => imported !== "" && imported !== "type")
        .map(([imported = "", local = imported]) => ({ module, imported, local })),
      ...(namespace === undefined ? [] : [{ module, imported: "*", local: namespace }]),
      ...(fallback === undefined ? [] : [{ module, imported: "default", local: fallback }]),
    ];
  });

const escape = (name: string): string => name.replace(/\$/gu, "\\$");

const markerUse = (source: Source, markers: readonly string[]): string | undefined => {
  const marker = markers.find((each) => source.code.includes(each));
  return marker === undefined ? undefined : `uses ${globalNames.get(marker)}`;
};

const spawnUse = (source: Source): string | undefined => {
  const imported = source.imports.find((specifier) => spawnImports.has(specifier));
  if (imported !== undefined) return `imports ${imported}`;
  const fromBun = bindings(source.code).find(
    ({ module, imported }) =>
      module === "bun" &&
      (bunSpawnNames.has(imported) || imported === "*" || imported === "default"),
  );
  if (fromBun !== undefined)
    return bunSpawnNames.has(fromBun.imported)
      ? `imports ${fromBun.imported} from bun`
      : "imports bun as a whole";
  const global = markerUse(source, spawnMarkers);
  if (global !== undefined) return global;
  return bunValue.test(source.code) ? "reads Bun as a value" : undefined;
};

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

const realTimeUse = (source: Source): string | undefined => {
  const imported = source.imports.find((specifier) => timerImports.has(specifier));
  if (imported !== undefined) return `imports ${imported}`;
  const fromBun = bindings(source.code).find(
    ({ module, imported }) =>
      module === "bun" && (imported === "sleep" || imported === "sleepSync"),
  );
  if (fromBun !== undefined) return `imports ${fromBun.imported} from bun`;
  return markerUse(source, timeMarkers) ?? effectUse(source).live;
};

const callText = (code: string, open: number): string => {
  if (code[open] === "`") {
    const close = code.slice(open + 1).search(/(?<!\\)`/u);
    return code.slice(open, close === -1 ? undefined : open + close + 2);
  }
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < code.length; i++) {
    const char = code[i];
    if (quote !== undefined) {
      if (char === "\\") i++;
      else if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return code.slice(open, i + 1);
  }
  return code.slice(open);
};

const literal =
  /\b(?:const|let|var)\s+([\w$]+)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|\[[^[\]]*\])/gu;
const notMember = "(?![\\w$])(?!\\s*[.[])";

const withConstants = (text: string, constants: ReadonlyMap<string, string>): string => {
  let expanded = text;
  const used = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, value] of constants) {
      if (
        used.has(name) ||
        !new RegExp(`(?<![\\w$.])${escape(name)}(?![\\w$])`, "u").test(expanded)
      )
        continue;
      used.add(name);
      expanded += ` ${value}`;
      grew = true;
    }
  }
  return expanded;
};

const bunCallees = (code: string): readonly string[] => [
  ...spawnMarkers,
  "__tiers_bun__\\s*\\[[^\\]]*\\]",
  ...[...code.matchAll(new RegExp(`\\{([^}]*)\\}\\s*=\\s*__tiers_bun__${notMember}`, "gu"))]
    .flatMap(([, names = ""]) => names.split(","))
    .map((part) => part.trim().split(/\s*:\s*/u))
    .filter(([name = ""]) => bunSpawnNames.has(name))
    .map(([name = "", local = name]) => escape(local)),
  ...[
    ...code.matchAll(
      new RegExp(`\\b(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*__tiers_bun__${notMember}`, "gu"),
    ),
  ].flatMap(([, local = ""]) => [
    `${escape(local)}\\.[\\w$]+`,
    `${escape(local)}\\s*\\[[^\\]]*\\]`,
  ]),
  ...[
    ...code.matchAll(
      /\b(?:const|let|var)\s+([\w$]+)\s*=\s*__tiers_(?:spawn|spawnSync|shell)__(?![\w$])/gu,
    ),
  ].map(([, local = ""]) => escape(local)),
];

const launchUse = (source: Source): string | undefined => {
  const callees = [
    ...bunCallees(source.code),
    ...bindings(source.code).flatMap(({ module, imported, local }) =>
      spawnImports.has(module) || module === "bun"
        ? imported === "*" || imported === "default"
          ? [`${escape(local)}\\.[\\w$]+`]
          : module === "bun" && !bunSpawnNames.has(imported)
            ? []
            : [escape(local)]
        : [],
    ),
  ];
  const constants = new Map(
    [...source.code.matchAll(literal)].map(([, name = "", value = ""]) => [name, value]),
  );
  const call = new RegExp(`(?<![\\w$.])(?:${callees.join("|")})\\s*(?=[(\`])`, "gu");
  for (const match of source.code.matchAll(call)) {
    const open = match.index + match[0].length;
    const first = callText(source.code, open);
    const args =
      source.code[open + first.length] === "`"
        ? first + callText(source.code, open + first.length)
        : first;
    const token = launchToken.exec(withConstants(args, constants))?.[0];
    if (token !== undefined) return `spawns ${token}`;
  }
  return undefined;
};

const resolveSpecifier = (specifier: string, dir: string): string | undefined => {
  try {
    return Bun.resolveSync(specifier, dir);
  } catch {
    return undefined;
  }
};

const helperPath = (root: string, from: string, specifier: string): string | undefined => {
  if (!specifier.startsWith(".")) return undefined;
  const resolved = resolveSpecifier(specifier, join(root, dirname(from)));
  if (resolved === undefined) return undefined;
  const path = relative(root, resolved);
  return !path.startsWith("..") && helperDir.test(path) && !testFile.test(path) ? path : undefined;
};

// A test's own file plus every helper under a test/ dir it reaches through relative imports.
const closure = (root: string, test: string, read: (path: string) => Source): readonly Source[] => {
  const seen = new Map<string, Source>();
  const visit = (path: string): void => {
    if (seen.has(path)) return;
    const source = read(path);
    seen.set(path, source);
    for (const specifier of source.imports) {
      const helper = helperPath(root, path, specifier);
      if (helper !== undefined) visit(helper);
    }
  };
  visit(test);
  return [...seen.values()];
};

const firstSignal = (
  sources: readonly Source[],
  use: (source: Source) => string | undefined,
): Signal | undefined => {
  for (const source of sources) {
    const what = use(source);
    if (what !== undefined) return { what, where: source.path };
  }
  return undefined;
};

const browserUse = (source: Source): string | undefined => {
  const hit = source.imports.find((specifier) => browserImports.some((re) => re.test(specifier)));
  return hit !== undefined ? `imports ${hit}` : launchUse(source);
};

const describeSignal = (test: string, signal: Signal): string =>
  signal.where === test ? signal.what : `${signal.what} in ${signal.where}`;

const effectWait = (test: string, sources: readonly Source[]): Signal | undefined => {
  const runner = firstSignal(sources, (source) => effectUse(source).runner);
  const wait = firstSignal(sources, (source) => effectUse(source).wait);
  if (runner === undefined || wait === undefined) return undefined;
  return {
    what: `uses ${describeSignal(test, runner)} and ${describeSignal(test, wait)}`,
    where: test,
  };
};

export const checkTestTiers = (
  root: string,
  files: readonly string[],
  declaration: Declaration,
): readonly string[] => {
  const problems: string[] = [];
  const tests = files.filter((path) => testFile.test(path));
  const known = new Set(files);
  const medium = new Map<string, string[]>();
  for (const entry of mediumEntries(declaration)) {
    for (const test of entry.args) {
      medium.set(test, [...(medium.get(test) ?? []), entry.component]);
      if (!known.has(test) || !testFile.test(test))
        problems.push(
          `${declarationFile}: medium test ${test} of component ${entry.component} is not a test file in the repo`,
        );
      else if (largeFile.test(test))
        problems.push(
          `${declarationFile}: ${test} of component ${entry.component} is large, so it cannot be medium too`,
        );
    }
  }
  for (const [test, components] of medium)
    if (components.length > 1)
      problems.push(
        `${declarationFile}: ${test} is selected by ${components.length} components (${components.join(", ")}); a medium test belongs to one`,
      );
  for (const [component, rule] of Object.entries(declaration.components)) {
    for (const pattern of globsOf(rule)) {
      const glob = new Bun.Glob(pattern);
      if (!files.some((path) => glob.match(path)))
        problems.push(
          `${declarationFile}: glob ${pattern} of component ${component} matches no file`,
        );
    }
  }

  const realRoot = realpathSync(root);
  const cache = new Map<string, Source>();
  const read = (path: string): Source => {
    const cached = cache.get(path);
    if (cached !== undefined) return cached;
    const text = readFileSync(join(root, path), "utf8");
    const transpiler = transpilers[path.endsWith(".tsx") ? "tsx" : "ts"];
    const source = {
      path,
      text,
      code: transpiler.transformSync(text),
      imports: transpiler.scanImports(text).map((entry) => entry.path),
    };
    cache.set(path, source);
    return source;
  };
  for (const test of tests) {
    const sources = closure(realRoot, test, read);
    const browser = firstSignal(sources, browserUse);
    if (browser !== undefined && !largeFile.test(test)) {
      const large = test.replace(/\.test\.(tsx?)$/u, ".large.test.$1");
      problems.push(
        `${test} starts a browser or Electron (${describeSignal(test, browser)}): rename it to ${large}, which only a large command in ${declarationFile} runs. See AGENTS.md "Tests".`,
      );
      continue;
    }
    if (largeFile.test(test)) continue;
    const spawn = firstSignal(sources, spawnUse);
    if (spawn !== undefined && !medium.has(test)) {
      problems.push(
        `${test} spawns a process (${describeSignal(test, spawn)}): add it to a [tests] entry of the ${suiteCommand} command in ${declarationFile}, under a component whose globs are the code it spawns. See AGENTS.md "Tests".`,
      );
      continue;
    }
    if (medium.has(test)) continue;
    const time = firstSignal(sources, realTimeUse) ?? effectWait(test, sources);
    if (time !== undefined)
      problems.push(
        `${test} is a small test that runs on the real clock (${describeSignal(test, time)}): run it under TestClock with it.effect from @effect/vitest. See docs/design.md section 21.`,
      );
  }
  return problems;
};

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  );
  if (listed.status !== 0) {
    console.error(`check-test-tiers: git ls-files failed: ${listed.stderr}`);
    process.exit(2);
  }
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));
  const declaration = (() => {
    try {
      return readDeclaration(root);
    } catch (error) {
      console.error(
        `${declarationFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return process.exit(1);
    }
  })();
  const problems = checkTestTiers(root, files, declaration);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
