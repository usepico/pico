import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Popover from "effect/ui/kit/Popover";
import type { Usage } from "@usepico/models/api";
import { modelLabel, ModelName } from "@usepico/models-ui/api";
import { icon, Daemon } from "@usepico/ui/client";
import { Found, UsageFooter, UsageUiApi } from "../api.ts";
import { dollars, tokens } from "../words.ts";
import styles from "./usage.module.css";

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

// The words after the dot of an Input or Output value, muted. The speed carries "~" because the time
// includes the wait for the first token.
const inputOf = ({ input, cacheRead, cacheWrite }: Usage) => {
  const sent = input + cacheRead + cacheWrite;
  return {
    count: tokens(sent),
    note: cacheRead > 0 ? `${Math.round((100 * cacheRead) / sent)}% cached` : undefined,
  };
};

const outputOf = ({ output }: Usage, modelMs: number | undefined) => {
  const speed = modelMs === undefined || modelMs <= 0 ? 0 : Math.round(output / (modelMs / 1000));
  return {
    count: tokens(output),
    note: speed > 0 ? `~${speed} tok/s` : undefined,
  };
};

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
          ? {
              provider: model.state.found.model.provider,
              model: model.state.found.model.model,
            }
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
        const { model, usage, requests, modelMs } = state.found;
        const name = Option.getOrElse(AsyncResult.value(h.queries.name), () => model.model);
        const row = (label: string, value: string, note?: string) =>
          h.tr.children(
            h.th.attr("scope", "row").children(label),
            h.td.children(
              value,
              note === undefined ? undefined : h.span.class(styles.dim).children(` · ${note}`),
            ),
          );
        const { count: sent, note: cached } = inputOf(usage);
        const { count: written, note: speed } = outputOf(usage, modelMs);
        return h.div.children(
          h.p.class(styles.model).children(modelLabel(name, model.effort)),
          h.table
            .class(styles.table)
            .children(
              h.tbody.children(
                usage.cost === undefined
                  ? undefined
                  : h.tr
                      .class(styles.cost)
                      .children(
                        h.th.attr("scope", "row").children("Estimated cost"),
                        h.td.children(dollars(usage.cost)),
                      ),
                row("Input", sent, cached),
                row("Output", written, speed),
                row("Model requests", `${requests}`),
              ),
            ),
        );
      }
    }
  },
});

// A press on empty space makes the browser focus the nearest focusable ancestor of what was pressed, so
// once the close has settled the focus goes back to the button when it sits on such an ancestor.
const ReturnFocus = Mount.make(
  "pico/usage-ui/ReturnFocus",
  { args: { open: Schema.Boolean, settled: Schema.Finite } },
  (button: HTMLElement, args, changes) =>
    Effect.gen(function* () {
      let settled = args.settled;
      if (args.open) button.focus({ preventScroll: true });
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const moved = next.settled !== settled;
          settled = next.settled;
          const active = document.activeElement;
          if (moved && !next.open && active !== button && active?.contains(button))
            button.focus({ preventScroll: true });
        }),
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);

const ItemMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Settled: { open: Schema.Boolean },
});

// A footer carries a plain button until its panel is first opened, so that the thousand footers of a long
// session carry no popover. From then on the popover stays mounted and its trigger is the one button,
// which gets the focus back from the popover itself.
const Phase = Schema.Literals(["Idle", "Open", "Shut"]);

export const UsageItem = Html.component({
  name: "UsageItem",
  props: UsageFooter.props,
  model: Schema.Struct({ phase: Phase, settled: Schema.Finite }),
  message: ItemMessage,
}).make({
  init: () => ({ phase: "Idle" as const, settled: 0 }),
  update: {
    Opened: ($) => $.evolve({ phase: () => "Open" as const }),
    Closed: ($) => $.evolve({ phase: () => "Shut" as const }),
    Settled: ($, { open }) => (open ? $.model : $.evolve({ settled: (n) => n + 1 })),
  },
  view: (h, { phase, settled }) => {
    if (!h.props.last) return h.span;
    const glyph = icon(h, "chart-no-axes-column", styles.icon);
    if (phase === "Idle")
      return h.button
        .class(styles.button)
        .attrs({
          type: "button",
          "aria-label": "Usage",
          "aria-haspopup": "dialog",
        })
        .on("click", ItemMessage.Opened())
        .children(glyph);
    const anchor = h.id("anchor");
    return Popover.Popover(h, {
      props: {
        open: phase === "Open",
        side: "bottom",
        align: "start",
        sideOffset: 4,
        anchor,
        topLayer: false,
        initialFocus: false,
      },
      onEmit: {
        RequestedOpen: () => ItemMessage.Opened(),
        RequestedClose: () => ItemMessage.Closed(),
        Settled: ({ open }) => ItemMessage.Settled({ open }),
      },
      view: (popover) =>
        h.span.class(styles.item).children(
          h.span.class(styles.anchor).attrs({ id: anchor, "aria-hidden": "true" }),
          popover
            .trigger({ element: h.button })
            .class(styles.button)
            .attrs({ type: "button", "aria-label": "Usage" })
            .onMount(ReturnFocus({ open: phase === "Open", settled }))
            .children(glyph),
          popover.portal(h.div)?.children(
            popover.positioner(h.div.class(styles.positioner)).children(
              popover
                .popup(h.div.class(styles.popup))
                .attr("aria-label", "Usage")
                .children(UsageBody(h, { key: "body", props: h.props })),
            ),
          ),
        ),
    });
  },
});
