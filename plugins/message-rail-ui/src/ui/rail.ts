import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { SideView, conversationAt } from "@usepico/conversation-ui/api";
import { Seq } from "@usepico/transcript/api";
import { Layout } from "@usepico/ui/client";
import { railType } from "../api.ts";
import { currentOf, ticksOf } from "../ticks.ts";
import styles from "./rail.module.css";

const RailMessage = UiSchema.TaggedEnum({
  Jumped: { seq: Seq },
  Left: {},
});

// When the pointer enters the rail, the list scrolls so that its current row is in the middle.
const CenterCurrent = Mount.make("pico/message-rail-ui/CenterCurrent", {}, (nav: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const center = () => {
        const row = nav.querySelector<HTMLElement>("[data-current][data-row]");
        const list = row?.parentElement;
        if (row === null || row === undefined || list === null || list === undefined) return;
        list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
      };
      nav.addEventListener("pointerenter", center);
      return () => nav.removeEventListener("pointerenter", center);
    }),
    (stop) => Effect.sync(stop),
  ).pipe(Effect.andThen(Effect.never), Effect.scoped, Effect.as(Component.noop)),
);

export const Rail = Html.component({
  name: "MessageRail",
  props: SideView(railType).props,
  model: Schema.Struct({ dismissed: Schema.Boolean }),
  message: RailMessage,
}).make({
  init: () => ({ dismissed: false }),
  update: {
    Jumped: ($, { seq }) =>
      $.evolve({ dismissed: true }).run(
        Layout.make(conversationAt({ session: $.props.session, seq, align: "start" })),
      ),
    Left: ($) => $.evolve({ dismissed: false }),
  },
  view: (h, { dismissed }) => {
    const { rows, at, side } = h.props;
    const ticks = ticksOf(rows);
    if (ticks.length < 2) return h.span;
    const current = currentOf(rows, ticks, at);
    const tick = (index: number) =>
      h.span
        .class(styles.tick)
        .attr("data-testid", "message-rail-ui/tick-mark")
        .attr("data-current", index === current ? "" : undefined);
    return h.nav
      .class(styles.rail)
      .attr("aria-label", "Your messages")
      .attr("data-testid", "message-rail-ui/rail")
      .attr("data-side", side)
      .style({ "--count": String(ticks.length) })
      .attr("data-dismissed", dismissed ? "" : undefined)
      .on("pointerleave", RailMessage.Left())
      .onMount(CenterCurrent())
      .children(
        h.div
          .class(styles.ticks)
          .attr("data-testid", "message-rail-ui/ticks")
          .children(
            ticks.map(({ seq, text }, index) =>
              h.button
                .key(`tick ${seq}`)
                .class(styles.target)
                .attr("type", "button")
                .attr("data-testid", "message-rail-ui/tick")
                .attr("aria-label", `Message ${index + 1}: ${text.slice(0, 80)}`)
                .attr("aria-current", index === current ? "true" : "false")
                .on("click", RailMessage.Jumped({ seq }))
                .children(tick(index)),
            ),
          ),
        h.div
          .class(styles.list)
          .attr("aria-hidden", "true")
          .attr("data-testid", "message-rail-ui/list")
          .children(
            h.p.class(styles.label).children("Your messages"),
            ticks.map(({ seq, text }, index) =>
              h.button
                .key(`row ${seq}`)
                .class(styles.row)
                .attr("type", "button")
                .attr("tabindex", "-1")
                .attr("data-row", "")
                .attr("data-testid", "message-rail-ui/row")
                .attr("data-current", index === current ? "" : undefined)
                .on("click", RailMessage.Jumped({ seq }))
                .children(
                  h.span
                    .class(styles.number)
                    .attr("data-testid", "message-rail-ui/row-number")
                    .children(String(index + 1)),
                  h.span.class(styles.text).children(text),
                  tick(index),
                ),
            ),
          ),
      );
  },
});
