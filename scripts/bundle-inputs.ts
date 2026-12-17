import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

export const sharedImport = /^(?:effect|@usepico\/kernel-api)(?:\/|$)/u;

export const manifest = (
  file: string,
): { readonly name?: unknown; readonly [key: string]: unknown } =>
  JSON.parse(readFileSync(file, "utf8"));

const loaders: Readonly<Record<string, "ts" | "tsx" | "js" | "jsx">> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
};

// Every file the module imports, directly or not, resolved the way bun resolves them at run time. bun
// build leaves out a different few of these from one run to the next, and orders some module
// initializers differently, so neither its output nor its own list of inputs names what a bundle is
// built from.
export const sourcesOf = (main: string, dir: string): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const queue = [main];
  for (const file of queue) {
    if (seen.has(file)) continue;
    seen.add(file);
    const loader = loaders[extname(file)];
    if (loader === undefined) continue;
    const imports = new Bun.Transpiler({ loader }).scanImports(readFileSync(file, "utf8"));
    for (const { path } of imports) {
      let resolved: string;
      try {
        resolved = Bun.resolveSync(path, sharedImport.test(path) ? dir : dirname(file));
      } catch {
        continue;
      }
      if (isAbsolute(resolved)) queue.push(resolved);
    }
  }
  return [...seen].toSorted();
};

// A package an extends names resolves the way TypeScript resolves it: from the node_modules above the
// config, to the file its subpath names, else the file its package.json's tsconfig field names, else
// its tsconfig.json.
const extendedPackage = (name: string, from: string): string | undefined => {
  const parts = name.split("/");
  const scope = name.startsWith("@") ? 2 : 1;
  const pkg = parts.slice(0, scope).join("/");
  const subpath = parts.slice(scope).join("/");
  for (let dir = from; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", pkg);
    if (existsSync(join(root, "package.json"))) {
      if (subpath !== "") return join(root, subpath);
      const { tsconfig } = manifest(join(root, "package.json"));
      return join(root, typeof tsconfig === "string" ? tsconfig : "tsconfig.json");
    }
    if (dirname(dir) === dir) return undefined;
  }
};

const extendsOf = (config: string): ReadonlyArray<string> => {
  try {
    const parsed: unknown = Bun.JSONC.parse(readFileSync(config, "utf8"));
    const extended =
      typeof parsed === "object" && parsed !== null && "extends" in parsed ? parsed.extends : [];
    return [extended].flat().filter((name) => typeof name === "string");
  } catch {
    return [];
  }
};

// The tsconfig.json or jsconfig.json bun build reads for a source: the nearest one above it, with
// the files its extends names, which can change how bun compiles the source. An extends that names no
// file this script finds is left out; its name is in the config that names it.
const configsOf = (source: string): ReadonlyArray<string> => {
  let nearest: string | undefined;
  for (let dir = dirname(source); nearest === undefined; dir = dirname(dir)) {
    nearest = ["tsconfig.json", "jsconfig.json"]
      .map((name) => join(dir, name))
      .find((file) => existsSync(file));
    if (dirname(dir) === dir) break;
  }
  const configs = nearest === undefined ? [] : [nearest];
  for (const config of configs) {
    for (const name of extendsOf(config)) {
      const named =
        name.startsWith(".") || isAbsolute(name)
          ? resolve(dirname(config), name)
          : extendedPackage(name, dirname(config));
      const file =
        named === undefined
          ? undefined
          : [named, `${named}.json`].find((path) =>
              statSync(path, { throwIfNoEntry: false })?.isFile(),
            );
      if (file !== undefined && !configs.includes(file)) configs.push(file);
    }
  }
  return configs;
};

// The package.json above a source, whose fields such as sideEffects change what bun bundles of it.
const packageOf = (source: string): ReadonlyArray<string> => {
  for (let dir = dirname(source); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return [join(dir, "package.json")];
    if (dirname(dir) === dir) return [];
  }
};

// What each file the bundles are built from held when it was read, by its path with the links above it resolved: the sources, the
// package.json files above them, the plugin's own package.json, which names the entries, and the
// configs bun compiles them with. A file that is gone holds "gone".
export type Snapshot = ReadonlyMap<string, string>;

// A link keeps its own path, so an entry that is a link and switches to another module the build reads
// still names a different input.
export const realOf = (file: string) =>
  existsSync(dirname(file)) ? join(realpathSync(dirname(file)), basename(file)) : resolve(file);

export const contentOf = (file: string) =>
  existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : "gone";

// The files bun loads include those a browser condition or field resolves an import to, which the walk,
// resolving the way bun runs code, does not reach. Each is read as bun loads it, with the package.json
// and configs a package the walk never reached brings, so a later read of them has something to compare
// with.
export const loadRecorder = () => {
  const loaded = new Set<string>();
  const read = new Map<string, string>();
  const plugin: Bun.BunPlugin = {
    name: "record-loaded-files",
    setup(builder) {
      builder.onLoad({ filter: /.*/u }, ({ path }) => {
        loaded.add(realOf(path));
        for (const file of [path, ...packageOf(path), ...configsOf(path)]) {
          const real = realOf(file);
          if (!read.has(real)) read.set(real, contentOf(file));
        }
        return undefined;
      });
    },
  };
  return { plugin, loaded, read };
};

export const snapshotOf = (sources: ReadonlyArray<string>, dir: string): Snapshot => {
  const real = [...new Set(sources.map(realOf))];
  const read = new Set([
    join(realpathSync(dir), "package.json"),
    ...real,
    ...real.flatMap(packageOf),
    ...real.flatMap(configsOf),
  ]);
  return new Map([...read].toSorted().map((file) => [file, contentOf(file)]));
};

// A file the build read reads the same after it as it did before, or, if it was first read while bun
// built, as it did when bun loaded it.
export const unchangedSince = (before: Snapshot, loaded: Snapshot, after: Snapshot) =>
  [...after].every(([file, content]) => (before.get(file) ?? loaded.get(file)) === content);

export const digestOf = (snapshot: Snapshot, dir: string) => {
  const hash = createHash("sha256");
  for (const [file, content] of snapshot)
    hash.update(`\0${relative(realpathSync(dir), file)}\0${content}`);
  return hash.digest("hex");
};
