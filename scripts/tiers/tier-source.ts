import { parse } from "@babel/parser";
import { type Statement, traverse } from "@babel/types";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { picoName } from "../imports/package-exports.ts";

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
// Bun's define replaces only reads of the real global, so once no written name holds a marker, every
// marker in the output is such a read.
const unmarked = (text: string) => text.split("__tiers_").join("__tiers$");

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

const blankLiterals = (code: string) => {
  const chars = code.split("");
  const blank = (start: number, end: number) => {
    for (let i = start; i < end; i++) if (chars[i] !== "\n") chars[i] = " ";
  };
  const bare: string[] = [];
  const ast = parse(code, { sourceType: "module", createImportExpressions: true });
  traverse(ast.program, (node, ancestors) => {
    const parent = ancestors.at(-1);
    const start = node.start ?? 0;
    const end = node.end ?? 0;
    if (node.type === "ImportDeclaration" && node.specifiers.length === 0)
      bare.push(node.source.value);
    else if (node.type === "StringLiteral" || node.type === "DirectiveLiteral") {
      if (parent?.key !== "source") blank(start + 1, end - 1);
    } else if (node.type === "TemplateElement") blank(start, end);
    else if (node.type === "RegExpLiteral") blank(start + 1, start + 1 + node.pattern.length);
  });
  return { code: chars.join(""), bare };
};

// Bun leaves an import bare (`import "x"`) once dead-code elimination removes the code that used it.
const liveImports = (
  scanned: readonly string[],
  bare: readonly string[],
  written: ReadonlySet<string>,
): readonly string[] => {
  const dead = new Map<string, number>();
  for (const specifier of bare)
    if (!written.has(specifier)) dead.set(specifier, (dead.get(specifier) ?? 0) + 1);
  return scanned.filter((specifier) => {
    const left = dead.get(specifier) ?? 0;
    if (left > 0) dead.set(specifier, left - 1);
    return left === 0;
  });
};

// Vitest keeps every import and re-export that is not `import type` or `export type`
// (verbatimModuleSyntax), so importing a module runs each one, used or not.
const evaluated = (statement: Statement): string | undefined => {
  switch (statement.type) {
    case "ImportDeclaration":
      return statement.importKind === "type" ? undefined : statement.source.value;
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
      return statement.exportKind === "type" ? undefined : statement.source?.value;
    default:
      return undefined;
  }
};

const writtenImports = (text: string, jsx: boolean) => {
  const bare = new Set<string>();
  const followed: string[] = [];
  const { body } = parse(text, {
    sourceType: "module",
    plugins: jsx ? ["typescript", "jsx"] : ["typescript"],
  }).program;
  for (const statement of body) {
    const source = evaluated(statement);
    if (source === undefined) continue;
    if (statement.type === "ImportDeclaration" && statement.specifiers.length === 0)
      bare.add(source);
    if (source.startsWith(".") || picoName(source) !== undefined) followed.push(source);
  }
  return { bare, followed };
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
    const jsx = path.endsWith("x");
    const transpiler = transpilers[reading][jsx ? "tsx" : "ts"];
    const codeWithLiterals = transpiler.transformSync(unmarked(text));
    const { code, bare } = blankLiterals(codeWithLiterals);
    const scanned = transpiler
      .scanImports(reading === "test" ? text : codeWithLiterals)
      .map((entry) => entry.path);
    const written = writtenImports(text, jsx);
    const source = {
      path,
      text,
      code,
      codeWithLiterals,
      imports: [
        ...(reading === "test" ? scanned : liveImports(scanned, bare, written.bare)),
        ...written.followed,
      ],
    };
    cache.set(key, source);
    return source;
  };
};
