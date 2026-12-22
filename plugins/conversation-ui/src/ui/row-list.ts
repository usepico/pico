import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";
import { type Row, RowList, RowView } from "../api.ts";
import { textOf } from "../rows.ts";

const viewName = (type: string) => `pico/conversation-ui/row/${type}`;

// A row's view comes from the window's context, where any plugin may provide it, and RowListView
// renders one only when its own context has it, so the list requires none of them.
const viewOf = (type: string) =>
  RowView(type) as unknown as Feature.Service<never, { readonly row: Row }, never>;

const Message = UiSchema.TaggedEnum({ Provided: { features: Schema.Array(Schema.String) } });

// A tab keeps the context it mounted with while the window's plugins change, so the Features the
// list may render are the ones in that context, which the subscription runs in.
const providedHere = Stream.fromEffect(
  Effect.map(UiPlugin.provided, (features) => Message.Provided({ features: [...features] })),
);

// Feature.render fails the list when no plugin provides the row's RowView, so a row whose view
// nobody provides shows as one line of text instead.
export const RowListView = Html.component({
  name: "RowList",
  props: RowList.props,
  model: Schema.Struct({ provided: Schema.NullOr(Schema.Array(Schema.String)) }),
  message: Message,
}).make({
  init: () => ({ provided: null }),
  update: {
    Provided: ($, { features }) => $.evolve({ provided: () => features }),
  },
  subscriptions: () => [Subscription.make("provided", providedHere)],
  view: (h, { provided }) =>
    provided === null
      ? h.p("Loading…")
      : h.ol.style({ listStyle: "none", padding: "0", margin: "0" }).children(
          h.props.rows.map((row) => {
            const key = `${row.type} ${row.key}`;
            const text = () => h.p(textOf(row));
            return h.li
              .key(key)
              .attr("data-type", row.type)
              .children(
                provided.includes(viewName(row.type))
                  ? viewOf(row.type).render(h, { key, props: { row }, fallback: text })
                  : text(),
              );
          }),
        ),
});
