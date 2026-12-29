import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
import { builtInOrder, FilePage, FileView, FilesUi, viewerTypes } from "./api.ts";
import { claimPaths } from "./ui/links.ts";
import { DirectoryView } from "./ui/directory.ts";
import { ImageView } from "./ui/image.ts";
import { basename } from "./ui/names.ts";
import { PageView } from "./ui/page.ts";
import { TextView } from "./ui/text.ts";

const order = { order: builtInOrder };
const marking = { order: builtInOrder, lines: true };

export default UiPlugin.define(FilesUi, {
  features: Layer.mergeAll(
    FilePage.toLayer(PageView),
    FileView(viewerTypes.directory).toLayer(DirectoryView),
    FileView(viewerTypes.text).toLayer(TextView),
    FileView(viewerTypes.image).toLayer(ImageView),
  ),
  hooks: [
    claimPaths,
    FilesUi.offer(viewerTypes.directory, (file) => file.kind === "directory", order),
    FilesUi.offer(
      viewerTypes.text,
      (file) => file.kind === "file" && file.content === "text",
      marking,
    ),
    FilesUi.offer(
      viewerTypes.image,
      (file) => file.kind === "file" && file.content === "image",
      order,
    ),
  ],
  titles: [UiPlugin.title(FilePage, ({ path }) => Stream.succeed(basename(path)))],
});
