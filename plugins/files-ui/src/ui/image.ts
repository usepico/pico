import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { imageFormat } from "@usepico/images/api";
import { Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "../actions.ts";
import { FileViewProps, readLimit } from "../schemas.ts";
import { basename } from "./names.ts";
import { sizeText } from "./size.ts";
import styles from "./files.module.css";

const State = UiSchema.TaggedEnum({
  Loading: {},
  Offline: {},
  Failed: { message: Schema.String },
  Loaded: { url: Schema.String },
});

const Message = UiSchema.TaggedEnum({ Became: { state: State } });

const mimes: Readonly<Record<string, string>> = {
  PNG: "image/png",
  JPEG: "image/jpeg",
  GIF: "image/gif",
  WebP: "image/webp",
};

const statesOf = (path: string, size: number) =>
  Stream.callback<typeof State.Type, never, Daemon>((states) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      yield* Queue.offer(states, State.Loading());
      const { data } = yield* daemon.call(FilesUiApi.actions.read, { path, length: size }).pipe(
        Effect.tapError((failed) =>
          Queue.offer(
            states,
            failed._tag === "Offline" ? State.Offline() : State.Failed({ message: failed.message }),
          ),
        ),
        Effect.retry({
          while: ({ _tag }) => _tag === "Offline",
          schedule: Schedule.spaced("1 second"),
        }),
      );
      const type = mimes[imageFormat(data) ?? ""] ?? "";
      const url = yield* Effect.acquireRelease(
        Effect.sync(() => URL.createObjectURL(new Blob([new Uint8Array(data)], { type }))),
        (made) => Effect.sync(() => URL.revokeObjectURL(made)),
      );
      yield* Queue.offer(states, State.Loaded({ url }));
    }).pipe(Effect.ignore),
  );

export const ImageView = Html.component({
  name: "FileImage",
  props: FileViewProps,
  model: Schema.Struct({
    state: State,
    last: Schema.NullOr(Schema.Struct({ path: Schema.String, url: Schema.String })),
  }),
  message: Message,
}).make({
  init: () => ({ state: State.Loading(), last: null }),
  update: {
    Became: ($, { state }) =>
      $.evolve({
        state: () => state,
        last: (last) =>
          state._tag === "Loaded" && $.props.file.kind === "file"
            ? { path: $.props.file.path, url: state.url }
            : last,
      }),
  },
  subscriptions: ({ props: { file } }) =>
    file.kind === "file" && file.size <= readLimit
      ? [
          Subscription.make("image", [file.path, file.version], () =>
            Stream.map(statesOf(file.path, file.size), (state) => Message.Became({ state })),
          ),
        ]
      : [],
  view: (h, { state, last }) => {
    const { file } = h.props;
    if (file.kind !== "file") return h.div;
    if (file.size > readLimit)
      return h.p
        .class(styles.notice)
        .attr("role", "status")
        .children(
          `This image is ${sizeText(file.size)}, more than ${sizeText(readLimit)}, so it is not shown.`,
        );
    if (state._tag === "Offline")
      return h.p
        .class(styles.notice)
        .attr("role", "status")
        .children("Available when connected to pico");
    if (state._tag === "Failed")
      return h.p
        .class(styles.notice)
        .attr("role", "alert")
        .children(`The image could not be read: ${state.message}`);
    const url =
      state._tag === "Loaded" ? state.url : last?.path === file.path ? last.url : undefined;
    return h.div
      .class(styles.picture)
      .attr("aria-busy", state._tag === "Loading" ? "true" : "false")
      .children(url !== undefined && h.img.attr("alt", basename(file.path)).attr("src", url));
  },
});
