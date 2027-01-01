import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { MentionsUi } from "@usepico/mentions-ui/api";
import { OpenFile, UiPlugin } from "@usepico/ui/client";
import {
  builtInOrder,
  Content,
  FilePage,
  FilePicture,
  FileView,
  FilesUi,
  filesSourceType,
  viewerTypes,
} from "./api.ts";
import { filesSource } from "./mentions.ts";
import { ContentView } from "./ui/content.ts";
import { claimFileMentions, claimPaths } from "./ui/links.ts";
import { DirectoryView } from "./ui/directory.ts";
import { ImageView } from "./ui/pictures/image.ts";
import { InlinePicture } from "./ui/pictures/inline-picture.ts";
import { pictureQueries } from "./ui/pictures/picture-queries.ts";
import { basename } from "./ui/names.ts";
import { isSvgName } from "./picture.ts";
import { pageViewOver } from "./ui/page.ts";
import { TextView } from "./ui/text.ts";

const order = { order: builtInOrder };

export default UiPlugin.define(FilesUi, {
  features: Layer.mergeAll(
    Layer.unwrap(Effect.map(OpenFile, (openFile) => FilePage.toLayer(pageViewOver(openFile)))),
    FilePicture.toLayer(InlinePicture).pipe(Layer.provide(pictureQueries)),
    FileView(viewerTypes.directory).toLayer(DirectoryView),
    FileView(viewerTypes.text).toLayer(TextView),
    FileView(viewerTypes.image).toLayer(ImageView),
    filesSource,
  ).pipe(Layer.provideMerge(Content.toLayer(ContentView))),
  hooks: [
    claimPaths,
    claimFileMentions,
    MentionsUi.hooks.sources.on("extend", (all) => [
      ...all,
      { type: ActionName.make(filesSourceType), title: "Files", order: 2 },
    ]),
    FilesUi.offer(viewerTypes.directory, (file) => file.kind === "directory", order),
    FilesUi.offer(viewerTypes.text, (file) => file.kind === "file" && file.content === "text", {
      ...order,
      lines: true,
    }),
    FilesUi.offer(
      viewerTypes.image,
      (file) => file.kind === "file" && (file.content === "image" || isSvgName(file.path)),
      order,
    ),
  ],
  titles: [UiPlugin.title(FilePage, ({ path }) => Stream.succeed(basename(path)))],
});
