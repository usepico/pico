// @effect-diagnostics nodeBuiltinImport:off
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, it } from "vitest";

const root = dirname(Bun.resolveSync("pdfjs-dist/package.json", import.meta.dirname));
const ours = readFileSync(`${import.meta.dirname}/ui/pdfjs-licenses.txt`, "utf8");

it.each([
  "LICENSE",
  "cmaps/LICENSE",
  "standard_fonts/LICENSE_FOXIT",
  "wasm/LICENSE_OPENJPEG",
  "wasm/LICENSE_PDFJS_OPENJPEG",
  "wasm/LICENSE_JBIG2",
  "wasm/LICENSE_PDFJS_JBIG2",
])("the page holds the text of pdfjs-dist's %s, as the version in use has it", (file) => {
  expect(ours).toContain(readFileSync(`${root}/${file}`, "utf8").trim());
});
