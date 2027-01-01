import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Tooltip from "effect/ui/kit/Tooltip";
import { ContextUsage } from "@usepico/compaction/api";
import { SessionId } from "@usepico/transcript/api";
import { Meter } from "../api.ts";
import { costLine, wordsOf } from "../words.ts";
import styles from "./meter.module.css";
import { Cost, Usage } from "./usage.ts";

const MeterMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  ReceivedCost: { amount: Schema.NullOr(Schema.Finite) },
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

const Tip = Html.component({
  name: "ContextTip",
  props: Schema.Struct({ session: SessionId, usage: ContextUsage }),
  model: Schema.Struct({ open: Schema.Boolean, cost: Schema.NullOr(Schema.Finite) }),
  message: MeterMessage,
}).make({
  init: () => ({ open: false, cost: null }),
  update: {
    Opened: ($) =>
      $.evolve({ open: true }).run(
        Cost.make({ session: $.props.session }).pipe(
          Command.map((amount) => MeterMessage.ReceivedCost({ amount })),
        ),
      ),
    Closed: ($) => $.evolve({ open: false, cost: null }).run(Command.interrupt(Cost)),
    ReceivedCost: ($, { amount }) => (amount === null ? $.model : $.evolve({ cost: amount })),
  },
  view: (h, { open, cost }) => {
    const words = wordsOf(h.props.usage);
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
              "data-testid": "context-window-ui/meter",
            })
            .children(words.ring === null ? undefined : ring(h, words.ring), words.label),
          tooltip
            .positioner(h.div.class(styles.positioner))
            .children(
              tooltip
                .popup(h.div.class(styles.popup))
                .children(
                  ...[...words.tip, ...(cost === null ? [] : [costLine(cost)])].map((line, at) =>
                    h.p.class(styles.line, at > 0 && styles.note).children(line),
                  ),
                ),
            ),
        ),
    });
  },
});

export const MeterView = Html.component({
  name: "ContextMeter",
  props: Meter.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { usage: { query: Usage, args: ($) => ({ session: $.props.session }) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const now = Option.getOrNull(AsyncResult.value(h.queries.usage));
    if (now === null || now.session !== h.props.session || now.usage === null) return h.span;
    return Tip(h, { key: now.session, props: { session: now.session, usage: now.usage } });
  },
});
