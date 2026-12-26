import * as Result from "effect/Result";
import { compileModuleCss, cssFile, moduleCssFile, plainCssProblem } from "./module-css.ts";

export { compileModuleCss } from "./module-css.ts";

const stylesheetExport = "pico/ui/stylesheet";

// The line of the first import of specifier in source, comment lines aside.
export const importLine = (source: string, specifier: string): number => {
  const imported = new RegExp(
    `^(?!\\s*//).*(?:\\bfrom|\\bimport|\\brequire)\\s*\\(?\\s*["']${RegExp.escape(specifier)}["']`,
    "u",
  );
  return (
    Math.max(
      0,
      source.split("\n").findIndex((line) => imported.test(line)),
    ) + 1
  );
};

export interface Source {
  readonly package: string;
  // The file's path from the package's directory.
  readonly shown: string;
}

// A ./ui export may import CSS Modules: each is checked, its classes scoped to its package, and its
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
      throw new Error(plainCssProblem(path, `${(await sourceOf(importer)).shown}:${line}`));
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
