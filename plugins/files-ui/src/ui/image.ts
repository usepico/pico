import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { isSvgName, pictureType, svgType } from "../picture.ts";
import { FileViewer } from "../viewer.ts";
import { FileOnDisk } from "../viewer-kit.ts";
import { basename } from "./names.ts";
import styles from "./files.module.css";

const Message = UiSchema.TaggedEnum({ Drawn: { url: Schema.String }, Broken: {} });

// Chromium draws part of a cut raster picture and fires load, and only createImageBitmap, which decodes the
// whole file, refuses it. It refuses an SVG as well, so an SVG is judged by the load and error of an image.
const drawable = async (blob: Blob, url: string) => {
  if (blob.type === svgType)
    return new Promise<boolean>((resolve) => {
      const probe = new Image();
      probe.onload = () => resolve(true);
      probe.onerror = () => resolve(false);
      probe.src = url;
    });
  try {
    (await createImageBitmap(blob)).close();
    return true;
  } catch {
    return false;
  }
};

// A picture written in place is cut until the last write, and watch reports it only at the start and at the end
// of a 2 s write, so a verdict of damage waits 3 s while a picture is on screen, and a newer version ends the wait.
const patience = "3 seconds";

const drawing = (file: typeof FileOnDisk.Type, data: Uint8Array, patient: boolean) =>
  Stream.callback<typeof Message.Type>((queue) =>
    Effect.gen(function* () {
      const type = pictureType(data) ?? (isSvgName(file.path) ? svgType : "");
      const blob = new Blob([new Uint8Array(data)], { type });
      const url = yield* Effect.acquireRelease(
        Effect.sync(() => URL.createObjectURL(blob)),
        (made) => Effect.sync(() => URL.revokeObjectURL(made)),
      );
      const whole = yield* Effect.promise(() => drawable(blob, url));
      if (!whole && patient) yield* Effect.sleep(patience);
      yield* Queue.offer(queue, whole ? Message.Drawn({ url }) : Message.Broken());
    }),
  );

const Picture = Html.component({
  name: "FilePicture",
  props: Schema.Struct({ file: FileOnDisk, data: Schema.Uint8Array }),
  model: Schema.Struct({ url: Schema.NullOr(Schema.String), broken: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ url: null, broken: false }),
  update: {
    Drawn: ($, { url }) => $.evolve({ url: () => url, broken: () => false }),
    Broken: ($) => $.evolve({ broken: () => true }),
  },
  subscriptions: ({ props: { file, data }, model }) => [
    Subscription.make("picture", [file.path, file.version], () =>
      drawing(file, data, model.url !== null),
    ),
  ],
  view: (h, { url, broken }) => {
    if (broken)
      return h.p
        .class(styles.notice)
        .attr("role", "alert")
        .children("This image cannot be shown because it contains errors.");
    return h.div
      .class(styles.picture)
      .children(url !== null && h.img.attr("alt", basename(h.props.file.path)).attr("src", url));
  },
});

export const ImageView = FileViewer.bytes(
  (h, { file, data }) => Picture(h, { key: file.path, props: { file, data } }),
  { noun: "image" },
);
