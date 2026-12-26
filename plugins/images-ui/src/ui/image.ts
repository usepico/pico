import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { type ImageRef, ImagesApi } from "@usepico/images/api";
import { Daemon } from "@usepico/ui/client";
import { Image } from "../api.ts";
import styles from "./image.module.css";

const State = UiSchema.TaggedEnum({
  Loading: {},
  Offline: {},
  Failed: { message: Schema.String },
  Loaded: { url: Schema.String },
});

const Message = UiSchema.TaggedEnum({ Became: { state: State } });

// The image's object URL lasts as long as the stream's scope, so as long as the view shows the image.
const statesOf = ({ session, hash }: ImageRef) =>
  Stream.callback<typeof State.Type, never, Daemon>((states) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      yield* Queue.offer(states, State.Loading());
      const { mime, data } = yield* daemon.call(ImagesApi.actions.read, { session, hash }).pipe(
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
      const url = yield* Effect.acquireRelease(
        Effect.sync(() => URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }))),
        (made) => Effect.sync(() => URL.revokeObjectURL(made)),
      );
      yield* Queue.offer(states, State.Loaded({ url }));
    }).pipe(Effect.ignore),
  );

export const ImageView = Html.component({
  name: "Image",
  props: Image.props,
  model: Schema.Struct({ state: State }),
  message: Message,
}).make({
  init: () => ({ state: State.Loading() }),
  update: { Became: ($, { state }) => $.evolve({ state: () => state }) },
  subscriptions: ({ props: { image } }) => [
    Subscription.make("image", [image.session, image.hash], () =>
      Stream.map(statesOf(image), (state) => Message.Became({ state })),
    ),
  ],
  view: (h, { state }) => {
    const { image, alt } = h.props;
    if (state._tag === "Offline")
      return h.span
        .class(styles.offline)
        .attr("role", "status")
        .children("Image available when connected to pico");
    if (state._tag === "Failed")
      return h.span
        .class(styles.failed)
        .attr("role", "alert")
        .children(`The image could not be loaded: ${state.message}`);
    return h.span
      .class(styles.box, state._tag === "Loading" && styles.loading)
      .style({ width: `${image.width}px`, aspectRatio: `${image.width} / ${image.height}` })
      .attr("aria-busy", state._tag === "Loading" ? "true" : "false")
      .children(
        state._tag === "Loaded" &&
          h.img.class(styles.image).attr("alt", alt).attr("src", state.url),
      );
  },
});
