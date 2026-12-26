import * as Result from "effect/Result";
import { compileModuleCss, cssFile, moduleCssFile, plainCssProblem } from "./module-css.ts";

export { compileModuleCss } from "./module-css.ts";

const stylesheetExport = "pico/ui/stylesheet";

// The line where source first imports specifier, comment lines aside, or none when no import is
// written the way this looks for.
export const importLine = (source: string, specifier: string): number | undefined => {
  const imported = new RegExp(
    `(?:\\bfrom|\\bimport|\\brequire)\\s*\\(?\\s*["'\`]${RegExp.escape(specifier)}["'\`]`,
    "gu",
  );
  for (const { 0: found, index } of source.matchAll(imported)) {
    const before = source.slice(0, index).split("\n");
    if (!/^\s*(?:\/\/|\/?\*)/u.test(before.at(-1) ?? ""))
      return before.length + found.split("\n").length - 1;
  }
  return undefined;
};

export interface Source {
  readonly package: string;
  // The file's path from that package's directory.
  readonly shown: string;
}

// A ./ui export may import CSS Modules: each is checked, its classes scoped to its source, and its
// CSS kept in sheets by its path. A plain .css import fails the build.
export const cssModules = (
  sourceOf: (file: string) => Promise<Source>,
  sheets: Map<string, string>,
): Bun.BunPlugin => ({
  name: "css-modules",
  setup(build) {
    build.onResolve({ filter: cssFile }, async ({ path, importer }) => {
      if (moduleCssFile.test(path)) return undefined;
      const line = importLine(await Bun.file(importer).text(), path);
      const { shown } = await sourceOf(importer);
      throw new Error(plainCssProblem(path, line === undefined ? shown : `${shown}:${line}`));
    });
    build.onLoad({ filter: cssFile }, async ({ path }) => {
      const { package: pkg, shown } = await sourceOf(path);
      const compiled = compileModuleCss(pkg, shown, await Bun.file(path).text());
      if (Result.isFailure(compiled)) throw new Error(compiled.failure.join("\n  "));
      sheets.set(path, compiled.success.code);
      return {
        contents: `export default ${JSON.stringify(compiled.success.classes)};`,
        loader: "js",
      };
    });
  },
});

// A module's code that also exports css under stylesheetExport, for the window to insert.
export const withStylesheet = (code: string, css: string) => {
  if (css === "") return code;
  const local = `stylesheet_${new Bun.CryptoHasher("sha256").update(css).digest("hex").slice(0, 16)}`;
  return `${code}\nconst ${local} = ${JSON.stringify(css)};\nexport { ${local} as ${JSON.stringify(stylesheetExport)} };\n`;
};
