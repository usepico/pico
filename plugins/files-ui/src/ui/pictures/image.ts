import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ContentHash } from "../../schemas.ts";
import { FileViewer } from "../../viewer.ts";
import { FileOnDisk } from "../../viewer-kit.ts";
import { basename } from "../names.ts";
import { objectUrl } from "./object-url.ts";
import styles from "../files.module.css";

const Message = UiSchema.TaggedEnum({ Drawn: { url: Schema.String }, Broken: {} });

// A picture still being written is cut when it is read, and the next look at the file comes within 2 s, so a cut picture waits 3 s before it counts as broken.
const patience = "3 seconds";

const drawing = (file: typeof FileOnDisk.Type, data: Uint8Array, patient: boolean) =>
  Stream.callback<typeof Message.Type>((queue) =>
    Effect.gen(function* () {
      const { url, whole } = yield* objectUrl(file.path, data);
      if (!whole && patient) yield* Effect.sleep(patience);
      yield* Queue.offer(queue, whole ? Message.Drawn({ url }) : Message.Broken());
    }),
  );

const Picture = Html.component({
  name: "FileImage",
  props: Schema.Struct({ file: FileOnDisk, data: Schema.Uint8Array, hash: ContentHash }),
  model: Schema.Struct({ url: Schema.NullOr(Schema.String), broken: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ url: null, broken: false }),
  update: {
    Drawn: ($, { url }) => $.evolve({ url: () => url, broken: () => false }),
    Broken: ($) => $.evolve({ broken: () => true }),
  },
  subscriptions: ({ props: { file, data, hash }, model }) => [
    Subscription.make("picture", [file.path, hash], () => drawing(file, data, model.url !== null)),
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
  (h, { file, data, hash }) => Picture(h, { key: file.path, props: { file, data, hash } }),
  { noun: "image" },
);
