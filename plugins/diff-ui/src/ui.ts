import * as Layer from "effect/Layer";
import { FileView, FileViewer, FilesUi } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { DiffUi, DiffView, patchViewType } from "./api.ts";
import { fileText, parsePatch } from "./patch.ts";
import { DiffComponent } from "./ui/diff.ts";
import styles from "./ui/patch.module.css";

const isPatch = (path: string) => /\.(?:patch|diff)$/iu.test(path);

let last: { readonly text: string; readonly parts: ReturnType<typeof parsePatch> } | undefined;
const parsed = (text: string) => {
  if (last?.text !== text) last = { text, parts: parsePatch(text) };
  return last.parts;
};

export default UiPlugin.define(DiffUi, {
  features: Layer.mergeAll(
    // @effect-diagnostics-next-line layerMergeAllWithDependencies:off -- the window gives each component every Feature
    DiffView.toLayer(DiffComponent),
    FileView(patchViewType).toLayer(
      FileViewer.text((h, { text }) => {
        const parts = parsed(text);
        if (text === "")
          return h.p.class(styles.notice).attr("role", "status").children("This file is empty.");
        const drawn = parts.some(({ kind }) => kind === "file");
        return h.div.class(styles.column).children(
          !drawn &&
            h.p
              .class(styles.notice)
              .attr("role", "status")
              .children("No diff found in this file, so it is shown as text."),
          parts.map((part, at) =>
            part.kind === "text"
              ? h.pre.key(`text ${at}`).class(styles.text).children(part.text)
              : DiffView.render(h, {
                  key: `file ${at}`,
                  props: { ...part.file, height: "content" },
                  fallback: () =>
                    h.pre.key(`file ${at}`).class(styles.text).children(fileText(part.file)),
                }),
          ),
        );
      }),
    ),
  ),
  hooks: [
    FilesUi.offer(
      patchViewType,
      (file) => file.kind === "file" && file.content === "text" && isPatch(file.path),
    ),
  ],
});
