import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { parse } from "@babel/parser";
import { traverseFast } from "@babel/types";
import * as Result from "effect/Result";
import { compileModuleCss, cssFile, moduleCssFile, plainCssProblem } from "./ui-css.ts";

const stylesheetExport = "pico/ui/stylesheet";

// The line of the first import statement or import() in source that names specifier.
const importLine = (file: string, source: string, specifier: string): number => {
  let line: number | undefined;
  traverseFast(
    parse(source, {
      sourceType: "module",
      plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
    }),
    (node) => {
      if (
        line === undefined &&
        (node.type === "ImportDeclaration" ||
          node.type === "ExportNamedDeclaration" ||
          node.type === "ExportAllDeclaration" ||
          node.type === "ImportExpression") &&
        node.source?.type === "StringLiteral" &&
        node.source.value === specifier
      )
        line = node.source.loc?.start.line;
    },
  );
  return line ?? 1;
};

// A ./ui export may import CSS Modules: each is checked, its classes scoped to the plugin, and its
// CSS kept in sheets by its real path. A plain .css import fails the build.
export const moduleCss = (
  name: string,
  show: (file: string) => string,
  sheets: Map<string, string>,
): Bun.BunPlugin => ({
  name: "module-css",
  setup(build) {
    build.onResolve({ filter: cssFile }, async ({ path, importer }) => {
      if (moduleCssFile.test(path)) return undefined;
      const line = importLine(importer, await Bun.file(importer).text(), path);
      throw new Error(plainCssProblem(path, `${show(importer)}:${line}`));
    });
    build.onLoad({ filter: cssFile }, async ({ path }) => {
      const compiled = compileModuleCss(name, show(path), await Bun.file(path).text());
      if (Result.isFailure(compiled)) throw new Error(compiled.failure.join("\n  "));
      sheets.set(realpathSync(path), compiled.success.code);
      return {
        contents: `export default ${JSON.stringify(compiled.success.classes)};`,
        loader: "js",
      };
    });
  },
});

// The bundle's CSS, in the order bun placed the modules that import it, as a string the module
// exports under stylesheetExport for the window to insert.
export const withStylesheet = (
  code: string,
  sheets: ReadonlyMap<string, string>,
  outputs: Bun.BuildMetafile["outputs"],
) => {
  const css = Object.values(outputs)
    .flatMap(({ inputs }) => Object.keys(inputs))
    .flatMap((input) => {
      const sheet = existsSync(input) ? sheets.get(realpathSync(input)) : undefined;
      return sheet === undefined ? [] : [sheet];
    })
    .join("");
  if (css === "") return code;
  const local = `stylesheet_${createHash("sha256").update(css).digest("hex").slice(0, 16)}`;
  return `${code}\nconst ${local} = ${JSON.stringify(css)};\nexport { ${local} as ${JSON.stringify(stylesheetExport)} };\n`;
};
