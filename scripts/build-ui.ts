import { readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { cssModules, withStylesheet } from "@usepico/page-build/css";
import { reachedFrom } from "@usepico/page-build/graph";
import { effectOfTheWindow } from "../plugins/ui/page/scripts/shared-effect.ts";

// The front end that the ./ui export of a package names, as the one browser module pico/ui serves the
// phone app, whose page gives it effect.
export const buildUi = async (packageDir: string) => {
  const dir = realpathSync(packageDir);
  const { name, exports } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    readonly name: string;
    readonly exports: { readonly "./ui": string };
  };
  const main = join(dir, exports["./ui"]);
  const sheets = new Map<string, string>();
  const build = await Bun.build({
    entrypoints: [main],
    target: "browser",
    format: "esm",
    metafile: true,
    plugins: [
      effectOfTheWindow(dir),
      cssModules(async (file) => ({ package: name, shown: relative(dir, file) }), sheets),
    ],
  });
  const [bundle] = build.outputs;
  if (bundle === undefined) throw new Error(`bundling ${main} made no file`);
  const css = reachedFrom(build.metafile?.inputs ?? {}, relative("", main))
    .map((file) => sheets.get(realpathSync(file)) ?? "")
    .join("");
  return withStylesheet(await bundle.text(), css);
};
