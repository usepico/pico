import * as Layer from "effect/Layer";
import { FileView, FileViewer, FilesUi, mebibytes, textLimit } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { HtmlUi, HtmlView, viewType } from "./api.ts";
import { FrameView } from "./ui/frame.ts";
import styles from "./ui/view.module.css";

const isHtml = (path: string) => /\.html?$/iu.test(path);

export default UiPlugin.define(HtmlUi, {
  features: Layer.mergeAll(
    // @effect-diagnostics-next-line layerMergeAllWithDependencies:off -- the window gives each component every Feature
    HtmlView.toLayer(FrameView),
    FileView(viewType).toLayer(
      FileViewer.text(
        (h, { file, text, truncated, top }) =>
          truncated
            ? h.p
                .class(styles.notice)
                .attr("role", "status")
                .children(
                  `This page is ${mebibytes(file.size)}, more than ${mebibytes(textLimit)}, so it is not shown.`,
                )
            : HtmlView.render(h, {
                key: "html",
                props: {
                  html: text,
                  title: file.path.slice(file.path.lastIndexOf("/") + 1),
                  height: "fill",
                  top,
                },
                fallback: () => h.pre.class(styles.notice).children(text),
              }),
        { foot: false },
      ),
    ),
  ),
  hooks: [
    FilesUi.offer(
      viewType,
      (file) => file.kind === "file" && file.content === "text" && isHtml(file.path),
    ),
  ],
});
