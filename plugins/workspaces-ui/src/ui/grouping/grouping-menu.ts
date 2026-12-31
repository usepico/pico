import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Menu from "effect/ui/kit/Menu";
import { icon } from "@usepico/ui/client";
import { Grouping } from "../../groups.ts";
import { GroupingQuery, SetGrouping } from "./grouping-state.ts";
import styles from "../tree.module.css";

const choices: ReadonlyArray<{ readonly value: Grouping; readonly label: string }> = [
  { value: "workspace", label: "Group by workspace" },
  { value: "needs-you", label: "Needs you first" },
];

const GroupingMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String },
  Settled: { open: Schema.Boolean },
});

const isGrouping = Schema.decodeUnknownOption(Grouping);

export const GroupingMenu = Html.component({
  name: "GroupingMenu",
  props: Schema.Struct({}),
  model: Schema.Struct({ open: Schema.Boolean, drawn: Schema.Boolean }),
  message: GroupingMessage,
  queries: { grouping: { query: GroupingQuery, args: () => ({}) } },
}).make({
  init: () => ({ open: false, drawn: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true, drawn: true }),
    Settled: ($, { open }) => $.evolve({ drawn: open }),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value }) =>
      Option.match(isGrouping(value), {
        onNone: () => $.evolve({ open: false }),
        onSome: (grouping) =>
          $.evolve({ open: false }).run(SetGrouping.make({ grouping }).pipe(Command.asNoop)),
      }),
  },
  view: (h, { open, drawn }) => {
    const chosen = AsyncResult.getOrElse(h.queries.grouping, (): Grouping => "workspace");
    return Menu.Menu(h, {
      props: {
        open,
        align: "end",
        items: choices.map(({ value, label }) => ({ value, label, checked: value === chosen })),
      },
      onEmit: {
        RequestedOpen: () => GroupingMessage.RequestedOpen(),
        RequestedClose: () => GroupingMessage.RequestedClose(),
        Picked: ({ value }) => GroupingMessage.Picked({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: ({ open: now }) => GroupingMessage.Settled({ open: now }),
      },
      view: (parts) =>
        h.div.class(styles.by).children(
          parts
            .trigger({ element: h.button.class(styles.byButton) })
            .attrs({ "aria-label": "Group sessions", title: "Group sessions" })
            .children(icon(h, "pico-workspaces-ui-grouping", styles.icon)),
          parts.positioner(h.div.class(styles.positioner)).children(
            parts.popup(h.div.class(styles.menu)).children(
              (open || drawn) &&
                parts
                  .radioGroup(h.div)
                  .attr("aria-label", "Group sessions")
                  .children(
                    ...choices.map(({ value, label }) =>
                      parts
                        .radioItem({
                          element: h.div.class(styles.item),
                          value,
                          closeOnClick: true,
                        })
                        .children(
                          h.span
                            .class(styles.tick)
                            .children(value === chosen && icon(h, "check", styles.icon)),
                          h.span.class(styles.itemLabel).children(label),
                        ),
                    ),
                  ),
            ),
          ),
        ),
    });
  },
});
