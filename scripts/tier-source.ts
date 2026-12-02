import { parse } from "@babel/parser";
import { type Node, traverseFast } from "@babel/types";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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

export type Source = {
  readonly path: string;
  readonly text: string;
  readonly code: string;
  readonly codeWithLiterals: string;
  readonly imports: readonly string[];
};
export type Signal = { readonly what: string; readonly where: string };
export type Reading = "test" | "module";
type Binding = { readonly module: string; readonly imported: string; readonly local: string };

const transpiler = (loader: "ts" | "tsx", reading: Reading) =>
  reading === "test"
    ? new Bun.Transpiler({ loader, define: globalMarkers })
    : new Bun.Transpiler({
        loader,
        define: { ...globalMarkers, "import.meta.main": "false" },
        trimUnusedImports: true,
      });
const transpilers = {
  test: { ts: transpiler("ts", "test"), tsx: transpiler("tsx", "test") },
  module: { ts: transpiler("ts", "module"), tsx: transpiler("tsx", "module") },
};

const specifierOf = (node: Node): Node | undefined =>
  node.type === "ImportDeclaration" ||
  node.type === "ExportAllDeclaration" ||
  node.type === "ExportNamedDeclaration" ||
  node.type === "ImportExpression"
    ? (node.source ?? undefined)
    : undefined;

const blankLiterals = (code: string) => {
  const chars = code.split("");
  const blank = (start: number, end: number) => {
    for (let i = start; i < end; i++) if (chars[i] !== "\n") chars[i] = " ";
  };
  const specifiers = new Set<Node>();
  const bare = new Set<string>();
  const bound = new Set<string>();
  const ast = parse(code, { sourceType: "module", createImportExpressions: true });
  traverseFast(ast.program, (node) => {
    const specifier = specifierOf(node);
    if (specifier !== undefined) specifiers.add(specifier);
    if (node.type === "ImportDeclaration")
      (node.specifiers.length === 0 ? bare : bound).add(node.source.value);
    const start = node.start ?? 0;
    const end = node.end ?? 0;
    if (node.type === "StringLiteral" || node.type === "DirectiveLiteral") {
      if (!specifiers.has(node)) blank(start + 1, end - 1);
    } else if (node.type === "TemplateElement") blank(start, end);
    else if (node.type === "RegExpLiteral") blank(start + 1, start + 1 + node.pattern.length);
  });
  // Bun leaves an import bare (`import "x"`) once dead-code elimination removes the code that used it.
  const onlyBare = (specifier: string) => bare.has(specifier) && !bound.has(specifier);
  return { code: chars.join(""), onlyBare };
};

const importStatement = /^import\s+([^;]+?)\s+from\s*"([^"]+)"/gmu;

export const bindings = (code: string): readonly Binding[] =>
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

export const escape = (name: string): string => name.replace(/\$/gu, "\\$");

export const markerUse = (source: Source, markers: readonly string[]): string | undefined => {
  const marker = markers.find((each) => source.code.includes(each));
  return marker === undefined ? undefined : `uses ${globalNames.get(marker)}`;
};

export const firstSignal = (
  sources: readonly Source[],
  use: (source: Source) => string | undefined,
): Signal | undefined => {
  for (const source of sources) {
    const what = use(source);
    if (what !== undefined) return { what, where: source.path };
  }
  return undefined;
};

export const describeSignal = (test: string, signal: Signal): string =>
  signal.where === test ? signal.what : `${signal.what} in ${signal.where}`;

export const sourceReader = (root: string): ((path: string, reading: Reading) => Source) => {
  const cache = new Map<string, Source>();
  return (path, reading) => {
    const key = `${reading} ${path}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const text = readFileSync(join(root, path), "utf8");
    const transpiler = transpilers[reading][path.endsWith(".tsx") ? "tsx" : "ts"];
    const codeWithLiterals = transpiler.transformSync(text);
    const { code, onlyBare } = blankLiterals(codeWithLiterals);
    const source = {
      path,
      text,
      code,
      codeWithLiterals,
      imports:
        reading === "test"
          ? transpiler.scanImports(text).map((entry) => entry.path)
          : transpiler
              .scanImports(codeWithLiterals)
              .map((entry) => entry.path)
              .filter((specifier) => !onlyBare(specifier)),
    };
    cache.set(key, source);
    return source;
  };
};
