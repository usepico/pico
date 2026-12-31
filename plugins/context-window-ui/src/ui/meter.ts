import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Tooltip from "effect/ui/kit/Tooltip";
import { Meter } from "../api.ts";
import { SessionId } from "@usepico/transcript/api";
import { costLine, wordsOf } from "../words.ts";
import styles from "./meter.module.css";
import { Cost, Usage } from "./usage.ts";

const MeterMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  ReceivedCost: { session: SessionId, asked: Schema.Int, amount: Schema.NullOr(Schema.Finite) },
});

const ring = (h: Html.H<typeof MeterMessage.Type>, filled: number) =>
  h.svg
    .class(styles.ring)
    .attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" })
    .children(
      h.circle.class(styles.track).attrs({ cx: "8", cy: "8", r: "6" }),
      filled > 0 &&
        h.circle.class(styles.arc).attrs({
          cx: "8",
          cy: "8",
          r: "6",
          pathLength: "100",
          "stroke-dasharray": `${filled} 100`,
        }),
    );

export const MeterView = Html.component({
  name: "ContextMeter",
  props: Meter.props,
  model: Schema.Struct({
    open: Schema.Boolean,
    asked: Schema.Int,
    cost: Schema.NullOr(Schema.Struct({ session: SessionId, amount: Schema.Finite })),
  }),
  message: MeterMessage,
  queries: { usage: { query: Usage, args: ($) => ({ session: $.props.session }) } },
}).make({
  init: () => ({ open: false, asked: 0, cost: null }),
  update: {
    Opened: ($) => {
      const { session } = $.props;
      const asked = $.model.asked + 1;
      return $.evolve({ open: true, asked, cost: null }).run(
        Cost.make({ session }).pipe(
          Command.map((amount) => MeterMessage.ReceivedCost({ session, asked, amount })),
        ),
      );
    },
    Closed: ($) => $.evolve({ open: false }),
    ReceivedCost: ($, { session, asked, amount }) =>
      amount !== null && asked === $.model.asked
        ? $.evolve({ cost: { session, amount } })
        : $.model,
  },
  view: (h, { open, cost }) => {
    const now = Option.getOrNull(AsyncResult.value(h.queries.usage));
    if (now === null || now.session !== h.props.session || now.usage === null) return h.span;
    const words = wordsOf(now.usage);
    return Tooltip.Tooltip(h, {
      props: { open, side: "top", sideOffset: 6, closeOnClick: false, describesTrigger: true },
      onEmit: {
        RequestedOpen: () => MeterMessage.Opened(),
        RequestedClose: () => MeterMessage.Closed(),
      },
      view: (tooltip) =>
        h.span.class(styles.root).children(
          tooltip
            .trigger(h.button)
            .class(styles.meter)
            .attrs({
              type: "button",
              "aria-label": words.name,
              "data-warning": words.warning ? "" : undefined,
            })
            .children(words.ring === null ? undefined : ring(h, words.ring), words.label),
          tooltip
            .positioner(h.div.class(styles.positioner))
            .children(
              tooltip
                .popup(h.div.class(styles.popup))
                .children(
                  ...[
                    ...words.tip,
                    ...(cost?.session === h.props.session ? [costLine(cost.amount)] : []),
                  ].map((line, at) => h.p.class(styles.line, at > 0 && styles.note).children(line)),
                ),
            ),
        ),
    });
  },
});
