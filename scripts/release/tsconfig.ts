import { dirname } from "node:path";
import { publishedIn } from "../imports/package-exports.ts";
import type { Shipped } from "./shipped.ts";

// Every import of effect or a pico package, wherever the importing file is, resolves to the
// release's copy.
const mapped = ({ manifest, own }: Shipped) => own || manifest.name === "effect";

// A .js target goes without its ending: tsc takes a mapped .js file as it is and finds no types beside it.
const pathsOf = (root: string, { dir, manifest }: Shipped) =>
  [...publishedIn(root)(dir).entries].flatMap(([subpath, [file]]) =>
    file === undefined
      ? []
      : [[`${manifest.name}${subpath.slice(1)}`, [`./${file.replace(/\.js$/u, "")}`]] as const],
  );

// A pattern whose paths all miss falls back to the importing file's node_modules, so a module only the
// author's newer effect has would load that effect beside pico's. This name ends the search. tsc finds
// the .d.in-pico.ts for it and refuses every import of a file with such an ending (TS6263), and Bun
// finds the .js, which throws for an import that tsc does not see.
const noSuchModule = "no-such-module.in-pico";

export const noSuchModuleFiles = {
  "no-such-module.d.in-pico.ts": "export {};\n",
  [`${noSuchModule}.js`]:
    'throw new Error("it imports a module of effect or @usepico that this pico does not have");\n',
};

const ownPathsOf = (root: string, packages: ReadonlyArray<Shipped>) => {
  const paths = Object.fromEntries(packages.flatMap((shipped) => pathsOf(root, shipped)));
  return {
    ...paths,
    "effect/*": [...(paths["effect/*"] ?? []), `./${noSuchModule}`],
    "@usepico/*": [`./${noSuchModule}`],
  };
};

// The checkout's *.d.ts for the imports a page half makes that TypeScript has no types for.
export const importTypes = ["css-modules", "text-imports"];

// Bun reads it as the daemon runs. tsc checks a plugin with it, where strict stays on, but an npm
// package without types is no error.
export const tsconfigOf = (root: string, packages: ReadonlyArray<Shipped>) => ({
  compilerOptions: {
    target: "ESNext",
    lib: ["ESNext", "DOM", "DOM.Iterable"],
    jsx: "react-jsx",
    module: "Preserve",
    moduleResolution: "Bundler",
    moduleDetection: "force",
    noEmit: true,
    allowImportingTsExtensions: true,
    verbatimModuleSyntax: true,
    strict: true,
    exactOptionalPropertyTypes: true,
    noImplicitAny: false,
    skipLibCheck: true,
    types: ["bun", ...importTypes],
    typeRoots: [
      "./types",
      ...packages
        .filter(({ manifest }) => manifest.name === "@types/bun")
        .map(({ dir }) => `./${dirname(dir)}`),
    ],
    paths: ownPathsOf(root, packages.filter(mapped)),
  },
});
