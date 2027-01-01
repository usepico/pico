// oxlint-disable import/no-nodejs-modules -- lists the folders of an installed package once, before the plugin's actions exist.
// @effect-diagnostics nodeBuiltinImport:off
import { readdirSync } from "node:fs";
import { dirname } from "node:path";

// What pdf.js asks for when it draws with the fonts of the system. Its other fonts stand in for those, and quickjs runs
// the scripts of a PDF, which pico never does.
const folders = {
  cmaps: /\.bcmap$/u,
  standard_fonts: /^Foxit(?:Symbol|Dingbats)\.pfb$/u,
  wasm: /^(?:openjpeg|jbig2)\.wasm$/u,
};

// The path of each file that pico/pdf-ui/read answers, by its name.
export const dataFiles = (): ReadonlyMap<string, string> => {
  const root = dirname(Bun.resolveSync("pdfjs-dist/package.json", import.meta.dirname));
  return new Map(
    Object.entries(folders).flatMap(([folder, holds]) =>
      readdirSync(`${root}/${folder}`)
        .filter((file) => holds.test(file))
        .map((file) => [`${folder}/${file}`, `${root}/${folder}/${file}`] as const),
    ),
  );
};
