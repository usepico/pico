import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { FilePage } from "@usepico/files-ui/api";
import { HtmlView } from "@usepico/html-ui/api";
import { EmbedView } from "@usepico/markdown-ui/api";
import { Daemon, Layout } from "@usepico/ui/client";
import { HtmlApi, PageRef, pageEmbedType } from "../api.ts";
import styles from "./page.module.css";

const State = UiSchema.TaggedEnum({
  Loading: {},
  Offline: {},
  Failed: { message: Schema.String },
  Loaded: { path: Schema.String, text: Schema.String },
});

const Message = UiSchema.TaggedEnum({ Became: { state: State }, Opened: { path: Schema.String } });

const refOf = Schema.decodeUnknownOption(PageRef);

const statesOf = (ref: PageRef) =>
  Stream.callback<typeof State.Type, never, Daemon>((states) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      yield* Queue.offer(states, State.Loading());
      const { path, text } = yield* daemon.call(HtmlApi.actions.read, ref).pipe(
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
      yield* Queue.offer(states, State.Loaded({ path, text }));
    }).pipe(Effect.ignore),
  );

export const PageEmbed = Html.component({
  name: "PageEmbed",
  props: EmbedView(pageEmbedType).props,
  model: Schema.Struct({ state: State }),
  message: Message,
}).make({
  init: () => ({ state: State.Loading() }),
  update: {
    Became: ($, { state }) => $.evolve({ state: () => state }),
    Opened: ($, { path }) => $.run(Layout.open(FilePage, { path }, { where: "beside" })),
  },
  subscriptions: ({ props: { data } }) =>
    Option.match(refOf(data), {
      onNone: () => [],
      onSome: (ref) => [
        Subscription.make("page", [ref.session, ref.hash, ref.name], () =>
          Stream.map(statesOf(ref), (state) => Message.Became({ state })),
        ),
      ],
    }),
  view: (h, { state }) => {
    const { data, alt } = h.props;
    const ref = Option.getOrUndefined(refOf(data));
    if (ref === undefined) return h.span.children(alt);
    const title = alt === "" ? ref.name : alt;
    const row = (open?: string) =>
      h.span.class(styles.row).children(
        h.span.class(styles.title).children(title),
        open !== undefined &&
          h.button
            .class(styles.open)
            .attrs({ type: "button", "aria-label": `Open ${title}` })
            .on("click", () => Message.Opened({ path: open }), { preventDefault: true })
            .children("Open"),
      );
    if (state._tag === "Offline")
      return h.span
        .class(styles.note)
        .attr("role", "status")
        .children("Page available when connected to pico");
    if (state._tag === "Failed")
      return h.span
        .class(styles.page)
        .children(
          row(),
          h.span
            .class(styles.failed)
            .attr("role", "alert")
            .children(`The page could not be loaded: ${state.message}`),
        );
    return h.span
      .class(styles.page)
      .attr("aria-busy", state._tag === "Loading" ? "true" : "false")
      .children(
        row(state._tag === "Loaded" ? state.path : undefined),
        state._tag === "Loaded" &&
          HtmlView.render(h, {
            key: "html",
            props: { html: state.text, title },
            fallback: () => h.span.children(title),
          }),
      );
  },
});
