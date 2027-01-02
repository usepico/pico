import * as Schema from "effect/Schema";
import { FileView } from "@usepico/files-ui/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const PdfUiApi = Plugin.api("pico/pdf-ui", {
  actions: {
    read: Action.define({
      description:
        "Read a data file that pdf.js needs to draw some PDFs: a character map of Chinese, Japanese or Korean text, the symbol or dingbats font, or a decoder of JPEG 2000 or JBIG2 pictures. name is its folder and file name in the pdfjs-dist package, such as cmaps/UniGB-UCS2-H.bcmap, standard_fonts/FoxitSymbol.pfb or wasm/openjpeg.wasm. The bytes of a name change only when pico is updated, so a caller can keep them. Fails for every other name. Use pico/files-ui/read for a person's own files.",
      input: Schema.Struct({ name: Schema.String }),
      output: Schema.Struct({ data: Schema.Uint8ArrayFromBase64 }),
    }),
  },
});

export const viewType = "pico/pdf-ui/view";

export const PdfUi = UiPlugin.api("pico/pdf-ui", { features: [FileView(viewType)] });
