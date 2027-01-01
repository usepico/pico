import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { FilePicture, FileView, FileViewer, FilesUi, pathOfHref } from "@usepico/files-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { EmbedView, Markdown } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { MarkdownPreview, pictureType, previewType } from "./api.ts";
import { folderOf, isMarkdown } from "./paths.ts";
import styles from "./ui/page.module.css";

const Embed = EmbedView(pictureType);
const readTarget = Schema.decodeUnknownOption(
  Schema.Struct({ href: Schema.String, base: Schema.NullOr(Schema.String) }),
);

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
    const target = Option.getOrUndefined(readTarget(data));
    const file = target === undefined ? undefined : pathOfHref(target.href, target.base);
    const label = alt === "" ? (target?.href ?? "") : alt;
    return file === undefined
      ? h.span.children(label)
      : FilePicture.render(h, {
          key: "picture",
          props: { path: file.path, alt, inLink },
          fallback: () => h.span.children(label),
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
            props: { text, base, localEmbed: ActionName.make(pictureType) },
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
