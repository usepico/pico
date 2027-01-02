import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import filesUi from "@usepico/files-ui";
import { Actions } from "@usepico/kernel-api";
import { tempDir, withKernel } from "@usepico/kernel/testing";
import pdfUi from "@usepico/pdf-ui";
import { PdfUiApi } from "@usepico/pdf-ui/api";
import ui from "@usepico/ui";

const { read } = PdfUiApi.actions;

const withPdfUi = (script: Parameters<typeof withKernel<void>>[1]) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    yield* withKernel(
      [
        ["ui", ui],
        ["files-ui", filesUi],
        ["pdf-ui", pdfUi],
      ],
      script,
      { dir, homedir: dir },
    );
  });

const ascii = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

it.effect("answers a character map, a font and a decoder by its name", () =>
  withPdfUi(
    Effect.gen(function* () {
      const map = yield* Actions.call(read, { name: "cmaps/UniGB-UCS2-H.bcmap" });
      expect(map.data.length).toBeGreaterThan(40_000);
      const font = yield* Actions.call(read, { name: "standard_fonts/FoxitSymbol.pfb" });
      expect(ascii(font.data.subarray(0, 40))).toContain("ChromSymbolOTF");
      for (const name of ["wasm/openjpeg.wasm", "wasm/jbig2.wasm"])
        expect(ascii((yield* Actions.call(read, { name })).data.subarray(0, 4))).toBe("\0asm");
    }),
  ),
);

it.effect.each([
  "package.json",
  "cmaps/../package.json",
  "cmaps/LICENSE",
  "../pdfjs-dist/cmaps/UniGB-UCS2-H.bcmap",
  "/etc/hosts",
  "wasm/quickjs-eval.wasm",
  "standard_fonts/LiberationSans-Regular.ttf",
  "wasm/openjpeg_nowasm_fallback.js",
  "",
])("fails for a name that is no data file: %j", (name) =>
  withPdfUi(
    Effect.gen(function* () {
      const failed = yield* Effect.orDie(Effect.flip(Actions.call(read, { name })));
      expect(failed.message).toBe(`pdf.js has no data file named ${name}`);
    }),
  ),
);
