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

// Bun reads it as the daemon runs. tsc checks a plugin with it, where strict stays on, but an npm
// package without types is no error.
export const tsconfigOf = (root: string, packages: ReadonlyArray<Shipped>) => ({
  compilerOptions: {
    target: "ESNext",
    lib: ["ESNext", "DOM", "DOM.Iterable"],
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
    types: ["bun"],
    typeRoots: packages
      .filter(({ manifest }) => manifest.name === "@types/bun")
      .map(({ dir }) => `./${dirname(dir)}`),
    paths: Object.fromEntries(packages.filter(mapped).flatMap((shipped) => pathsOf(root, shipped))),
  },
});
