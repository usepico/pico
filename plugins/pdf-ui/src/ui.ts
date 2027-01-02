import * as Component from "effect/ui/Component";
import { FileView, FileViewer, FilesUi } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { PdfUi, viewType } from "./api.ts";
import { PdfPages } from "./ui/pdf.ts";
import { Workers } from "./ui/workers.ts";

// By the name alone: a file that is written again is empty for a moment, which counts as text, and the pages on screen
// would go with the view.
const isPdf = (path: string) => /\.pdf$/iu.test(path);

export default UiPlugin.define(PdfUi, {
  features: FileView(viewType).toLayer(
    FileViewer.bytes(
      (h, { file, data, hash, viewer }) =>
        PdfPages(h, {
          key: file.path,
          props: { path: file.path, data, hash, ...(viewer === undefined ? {} : { viewer }) },
        }),
      { noun: "PDF" },
    ).pipe(Component.provide(Workers.layer, { local: true })),
  ),
  hooks: [FilesUi.offer(viewType, (file) => file.kind === "file" && isPdf(file.path))],
});
