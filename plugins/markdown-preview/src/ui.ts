import { FileView, FileViewer, FilesUi } from "@usepico/files-ui/api";
import { Markdown } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { MarkdownPreview, previewType } from "./api.ts";
import { folderOf, isMarkdown } from "./paths.ts";
import styles from "./ui/page.module.css";

export default UiPlugin.define(MarkdownPreview, {
  features: FileView(previewType).toLayer(
    FileViewer.text((h, { file, text }) =>
      h.div.class(styles.column).children(
        Markdown.render(h, {
          key: "markdown",
          props: { text, base: folderOf(file.path) },
          fallback: () => h.pre.class(styles.source).children(text),
        }),
      ),
    ),
  ),
  hooks: [
    FilesUi.offer(
      previewType,
      (file) => file.kind === "file" && file.content === "text" && isMarkdown(file.path),
    ),
  ],
});
