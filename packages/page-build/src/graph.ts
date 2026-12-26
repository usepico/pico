type Inputs = Bun.BuildMetafile["inputs"];

// entry and what it imports, each module after its own imports, as they run.
export const reachedFrom = (inputs: Inputs, entry: string): ReadonlyArray<string> => {
  const found = new Set<string>();
  const order: Array<string> = [];
  const visit = (file: string) => {
    const input = inputs[file];
    if (input === undefined || found.has(file)) return;
    found.add(file);
    for (const { path } of input.imports) visit(path);
    order.push(file);
  };
  visit(entry);
  return order;
};

const builtin = /^(?:node|bun):/u;

// Bun would stop at a name its polyfill of such a module lacks, in whichever package that is. Left out of
// the build, the import shows in the graph, which leads to the author's own.
export const builtinsLeftOut: Bun.BunPlugin = {
  name: "builtins-left-out",
  setup: (build) => {
    build.onResolve({ filter: builtin }, ({ path }) => ({ path, external: true }));
  },
};

const url = /^(?:https?:)?\/\//u;

export interface Outside {
  // The author's file and import that lead to it.
  readonly file: string;
  readonly specifier: string;
  readonly why: string;
}

// Bun's browser build gives an import of a module built into Node an empty object or a polyfill, and
// leaves a URL import out, and a node: import is left out here, so each would fail only when it runs. isAuthors tells the files whose
// author reads the answer from those of a package.
export const outsideThePage = (
  inputs: Inputs,
  entry: string,
  isAuthors: (file: string) => boolean,
): Outside | undefined => {
  const order = reachedFrom(inputs, entry);
  const importsOf = (file: string) => inputs[file]?.imports ?? [];
  const lacking = (file: string) =>
    importsOf(file).find(({ path }) => builtin.test(path) || url.test(path));
  for (const file of order.filter(isAuthors)) {
    const direct = lacking(file);
    if (direct !== undefined)
      return {
        file,
        specifier: direct.original ?? direct.path,
        why: builtin.test(direct.path)
          ? "which is built into Node; a browser has no such module"
          : "which is not on this machine; a page loads only what its build found",
      };
    for (const { path, original } of importsOf(file)) {
      if (isAuthors(path)) continue;
      const found = reachedFrom(inputs, path).flatMap((inner) => lacking(inner) ?? [])[0];
      if (found !== undefined)
        return {
          file,
          specifier: original ?? path,
          why: `which needs ${found.original ?? found.path}; a browser has no such module`,
        };
    }
  }
  return undefined;
};
