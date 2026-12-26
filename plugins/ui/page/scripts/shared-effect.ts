// The window's one copy of effect, which its page and every UI plugin import through an import map.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative } from "node:path";

const page = join(import.meta.dirname, "..");

export const effectImport = /^effect(?:\/|$)/u;

const rootFrom = (dir: string) =>
  dirname(realpathSync(Bun.resolveSync("effect/package.json", dir)));

const resolved = (name: string, from: string) => {
  try {
    return realpathSync(Bun.resolveSync(name, from));
  } catch {
    return undefined;
  }
};

// The name an import gives the module at path in effect's dist, and its URL beside the page. A path has
// backslashes on Windows.
export const moduleAt = (path: string) => {
  const file = `effect/${path.replaceAll("\\", "/")}`;
  return { name: file.replace(/\/index\.js$|\.js$/u, ""), url: `./${file}` };
};

// The file of each module that dir's effect exports, by the name an import gives it.
const modulesFrom = (dir: string): ReadonlyMap<string, string> => {
  const dist = join(rootFrom(dir), "dist");
  return new Map(
    [...new Bun.Glob("**/*.js").scanSync(dist)].toSorted().flatMap((path) => {
      const { name } = moduleAt(path);
      const file = join(dist, path);
      return resolved(name, dir) === file ? [[name, file] as const] : [];
    }),
  );
};

// Finds, for a module, the files that lead from it to one built into Node, which it names last.
const nodePaths = () => {
  const imports = new Map<string, ReadonlyArray<string>>();
  const importsOf = (file: string) => {
    const known = imports.get(file);
    if (known !== undefined) return known;
    const found = new Bun.Transpiler({ loader: "js" })
      .scanImports(readFileSync(file, "utf8"))
      .map(({ path }) =>
        isBuiltin(path) ? path : realpathSync(Bun.resolveSync(path, dirname(file))),
      );
    imports.set(file, found);
    return found;
  };
  return (module: string): ReadonlyArray<string> | undefined => {
    const via = new Map([[module, [module]]]);
    for (const [file, path] of via)
      for (const next of importsOf(file)) {
        if (isBuiltin(next)) return [...path, next];
        if (!via.has(next)) via.set(next, [...path, next]);
      }
    return undefined;
  };
};

// Leaves each import of effect in a bundle of the package in dir to the window, and fails one that
// dir's effect does not export or that needs Node.
export const effectOfTheWindow = (dir: string): Bun.BunPlugin => ({
  name: "effect-of-the-window",
  setup(build) {
    const root = rootFrom(dir);
    const modules = modulesFrom(dir);
    const nodePathOf = nodePaths();
    build.onResolve({ filter: effectImport }, ({ path, importer }) => {
      const refuse = (why: string) =>
        new Error(`${relative(realpathSync(dir), realpathSync(importer))} imports ${path}, ${why}`);
      const module = modules.get(path);
      if (module === undefined) throw refuse("which is not a public module of effect");
      const nodePath = nodePathOf(module);
      if (nodePath !== undefined)
        throw refuse(
          `which has no browser build: ${nodePath.map((file) => (isBuiltin(file) ? file : relative(root, file))).join(" -> ")}`,
        );
      return { path, external: true };
    });
  },
});

// Writes every module of effect a browser can run into <out>/effect, and gives the import map for
// the page's HTML and the source its Content-Security-Policy allows the map with.
export const buildSharedEffect = async (out: string) => {
  const dist = join(rootFrom(page), "dist");
  const nodePathOf = nodePaths();
  const modules = [...modulesFrom(page)].filter(([, file]) => nodePathOf(file) === undefined);
  const result = await Bun.build({
    entrypoints: modules.map(([, file]) => file),
    root: dist,
    outdir: join(out, "effect"),
    target: "browser",
    format: "esm",
    splitting: true,
    minify: true,
    naming: { entry: "[dir]/[name].js", chunk: "chunks/[hash].js" },
  });
  if (!result.success) throw new AggregateError(result.logs, "the shared effect build failed");
  const map = JSON.stringify({
    imports: Object.fromEntries(
      modules.map(([name, file]) => [name, moduleAt(relative(dist, file)).url]),
    ),
  });
  return {
    tag: `<script type="importmap">${map}</script>`,
    csp: `'sha256-${createHash("sha256").update(map).digest("base64")}'`,
  };
};
