import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { FilePicture, FileView, FileViewer, FilesUi } from "@usepico/files-ui/api";
import { EmbedView, Markdown } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { MarkdownPreview, pictureType, previewType } from "./api.ts";
import { embedsOf } from "./embeds.ts";
import { folderOf, isMarkdown } from "./paths.ts";
import styles from "./ui/page.module.css";

const Embed = EmbedView(pictureType);
const readPath = Schema.decodeUnknownOption(Schema.Struct({ path: Schema.String }));

const PictureEmbed = Html.component({
  name: "MarkdownPreviewPicture",
  props: Embed.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { data, alt, inLink } = h.props;
    const file = Option.getOrUndefined(readPath(data));
    return file === undefined
      ? h.span.children(alt)
      : FilePicture.render(h, {
          key: "picture",
          props: { path: file.path, alt, inLink },
          fallback: () => h.span.children(alt),
        });
  },
});

export default UiPlugin.define(MarkdownPreview, {
  features: Layer.mergeAll(
    FileView(previewType).toLayer(
      FileViewer.text((h, { file, text }) => {
        const base = folderOf(file.path);
        return h.div.class(styles.column).children(
          Markdown.render(h, {
            key: "markdown",
            props: { text, base, embeds: embedsOf(text, base) },
            fallback: () => h.pre.class(styles.source).children(text),
          }),
        );
      }),
    ),
    Embed.toLayer(PictureEmbed),
  ),
  hooks: [
    FilesUi.offer(
      previewType,
      (file) => file.kind === "file" && file.content === "text" && isMarkdown(file.path),
    ),
  ],
});
