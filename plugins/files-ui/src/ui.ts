import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { MentionsUi } from "@usepico/mentions-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { builtInOrder, FilePage, FileView, FilesUi, filesSourceType, viewerTypes } from "./api.ts";
import { filesSource } from "./mentions.ts";
import { claimPaths } from "./ui/links.ts";
import { DirectoryView } from "./ui/directory.ts";
import { ImageView } from "./ui/image.ts";
import { basename } from "./ui/names.ts";
import { PageView } from "./ui/page.ts";
import { TextView } from "./ui/text.ts";

const order = { order: builtInOrder };

export default UiPlugin.define(FilesUi, {
  features: Layer.mergeAll(
    FilePage.toLayer(PageView),
    FileView(viewerTypes.directory).toLayer(DirectoryView),
    FileView(viewerTypes.text).toLayer(TextView),
    FileView(viewerTypes.image).toLayer(ImageView),
    filesSource,
  ),
  hooks: [
    claimPaths,
    // pico/skills-ui adds Skills in the init stage, so Files follows it here and a filter handler can still drop it.
    MentionsUi.hooks.sources.on("extend", (all) => [
      ...all,
      { type: ActionName.make(filesSourceType), title: "Files" },
    ]),
    FilesUi.offer(viewerTypes.directory, (file) => file.kind === "directory", order),
    FilesUi.offer(viewerTypes.text, (file) => file.kind === "file" && file.content === "text", {
      ...order,
      lines: true,
    }),
    FilesUi.offer(
      viewerTypes.image,
      (file) => file.kind === "file" && file.content === "image",
      order,
    ),
  ],
  titles: [UiPlugin.title(FilePage, ({ path }) => Stream.succeed(basename(path)))],
});
