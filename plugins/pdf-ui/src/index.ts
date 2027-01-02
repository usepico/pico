import * as Effect from "effect/Effect";
import { FilesUiApi } from "@usepico/files-ui/api";
import { ActionFailed, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { PdfUiApi } from "./api.ts";
import { dataFiles } from "./data-files.ts";

export const pdfUi = Plugin.define(PdfUiApi, {
  requires: [UiApi, FilesUiApi],
  setup: () =>
    Effect.sync(() => {
      const files = dataFiles();
      return {
        read: {
          run: ({ name }) => {
            const path = files.get(name);
            return path === undefined
              ? Effect.fail(ActionFailed.failed(`pdf.js has no data file named ${name}`))
              : Effect.map(
                  Effect.promise(() => Bun.file(path).bytes()),
                  (data) => ({ data }),
                );
          },
        },
      };
    }),
});

export default pdfUi;
