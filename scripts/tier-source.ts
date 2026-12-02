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
  readonly imports: readonly string[];
};
export type Signal = { readonly what: string; readonly where: string };
type Binding = { readonly module: string; readonly imported: string; readonly local: string };

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts", define: globalMarkers }),
  tsx: new Bun.Transpiler({ loader: "tsx", define: globalMarkers }),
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

export const sourceReader = (root: string): ((path: string) => Source) => {
  const cache = new Map<string, Source>();
  return (path) => {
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
};
