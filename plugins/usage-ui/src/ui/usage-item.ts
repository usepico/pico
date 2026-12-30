import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as Popover from "effect/ui/kit/Popover";
import { modelLabel, ModelName } from "@usepico/models-ui/api";
import { icon, Daemon } from "@usepico/ui/client";
import { Usage } from "@usepico/models/api";
import { ModelRef } from "@usepico/models/api";
import { UsageFooter, UsageUiApi } from "../api.ts";
import { dollars, tokens } from "../words.ts";
import styles from "./usage.module.css";

const Found = Schema.Struct({ model: ModelRef, usage: Usage, since: Usage });

const State = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { message: Schema.String },
  Offline: { reason: Schema.String },
  Gone: {},
  Read: { found: Found },
});

const BodyMessage = UiSchema.TaggedEnum({ Became: { state: State } });

const statesOf = (
  session: typeof UsageFooter.props.Type.session,
  seq: typeof UsageFooter.props.Type.seq,
) =>
  Stream.fromEffect(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      return yield* daemon.call(UsageUiApi.actions.usage, { session, seq }).pipe(
        Effect.map((answer) =>
          answer._tag === "Found" ? State.Read({ found: answer }) : State.Gone(),
        ),
        Effect.catch((failed) =>
          Effect.succeed(
            failed._tag === "Offline"
              ? State.Offline({ reason: failed.reason })
              : State.Failed({ message: failed.message }),
          ),
        ),
      );
    }),
  );

const rows = [
  ["Input", "input"],
  ["Cache read", "cacheRead"],
  ["Cache write", "cacheWrite"],
  ["Output", "output"],
] as const;

const UsageBody = Html.component({
  name: "UsageBody",
  props: UsageFooter.props,
  model: Schema.Struct({ state: State }),
  message: BodyMessage,
  queries: {
    name: {
      query: ModelName,
      args: ({ model }) =>
        model.state._tag === "Read"
          ? { provider: model.state.found.model.provider, model: model.state.found.model.model }
          : undefined,
    },
  },
}).make({
  init: () => ({ state: State.Loading() }),
  update: { Became: ($, { state }) => $.evolve({ state: () => state }) },
  subscriptions: ({ props: { session, seq } }) => [
    Subscription.make("usage", [session, seq], () =>
      Stream.map(statesOf(session, seq), (state) => BodyMessage.Became({ state })),
    ),
  ],
  view: (h, { state }) => {
    switch (state._tag) {
      case "Loading":
        return h.p.class(styles.note).attr("role", "status").children("Reading the usage");
      case "Offline":
        return h.p
          .class(styles.note)
          .attr("role", "alert")
          .children(
            `The usage could not be read: pico is not reachable (${state.reason}). Try again once it is running.`,
          );
      case "Failed":
        return h.p
          .class(styles.note)
          .attr("role", "alert")
          .children(`The usage could not be read: ${state.message}`);
      case "Gone":
        return h.p.class(styles.note).children("This reply has no stored usage.");
      case "Read": {
        const { model, usage, since } = state.found;
        const name = Option.getOrElse(AsyncResult.value(h.queries.name), () => model.model);
        return h.div.children(
          h.p.class(styles.model).children(modelLabel(name, model.effort)),
          h.table
            .class(styles.table)
            .children(
              h.thead.children(
                h.tr.children(
                  h.th.attr("scope", "col").children(h.span.class(styles.hidden).children("Kind")),
                  h.th.attr("scope", "col").children("This message"),
                  h.th.attr("scope", "col").children("Since you asked"),
                ),
              ),
              h.tbody.children(
                ...rows.map(([label, field]) =>
                  h.tr.children(
                    h.th.attr("scope", "row").children(label),
                    h.td.children(tokens(usage[field])),
                    h.td.children(tokens(since[field])),
                  ),
                ),
                usage.cost === undefined
                  ? undefined
                  : h.tr
                      .class(styles.total)
                      .children(
                        h.th.attr("scope", "row").children("Estimated cost"),
                        h.td.children(dollars(usage.cost)),
                        h.td.children(since.cost === undefined ? "" : dollars(since.cost)),
                      ),
              ),
            ),
        );
      }
    }
  },
});

const ItemMessage = UiSchema.TaggedEnum({ Opened: {}, Closed: {} });

const ButtonRef = Html.ref("UsageButton", "button");

const focusButton = HtmlCommand.focus(ButtonRef, () => Component.noop);

// The popover is mounted only while the panel is open, so that the thousand footers of a long session
// carry a button each and no popover.
export const UsageItem = Html.component({
  name: "UsageItem",
  props: UsageFooter.props,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ItemMessage,
}).make({
  init: () => ({ open: false }),
  update: {
    Opened: ($) => $.evolve({ open: true }).run(focusButton),
    Closed: ($) => $.evolve({ open: false }).run(focusButton),
  },
  view: (h, { open }) => {
    const glyph = icon(h, "chart-no-axes-column", styles.icon);
    if (!open)
      return h.span
        .class(styles.item)
        .children(
          h.button
            .ref(ButtonRef)
            .class(styles.button)
            .attrs({ type: "button", "aria-label": "Usage", "aria-expanded": "false" })
            .on("click", ItemMessage.Opened())
            .children(glyph),
        );
    return Popover.Popover(h, {
      props: { open, side: "bottom", align: "start", sideOffset: 4 },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => ItemMessage.Closed(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.span
          .class(styles.item)
          .children(
            popover
              .trigger({ element: h.button })
              .ref(ButtonRef)
              .class(styles.button)
              .attrs({ type: "button", "aria-label": "Usage" })
              .children(glyph),
            popover
              .portal(h.div)
              ?.children(
                popover
                  .positioner(h.div.class(styles.positioner))
                  .children(
                    popover
                      .popup(h.div.class(styles.popup))
                      .children(UsageBody(h, { key: "body", props: h.props })),
                  ),
              ),
          ),
    });
  },
});
