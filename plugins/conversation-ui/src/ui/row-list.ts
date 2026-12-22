import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";
import { type Row, RowList, RowView } from "../api.ts";
import { textOf } from "../rows.ts";

// The window mounts a tab again with a new context when the UI plugins change, and a RowView the
// list renders must be in that context, so the query starts over with each mount rather than answer
// from the cache what the plugins were.
export class Provided extends Query.StreamService<Provided>()("pico/conversation-ui/Provided", {
  success: Schema.Array(Schema.String),
  error: Schema.Never,
  idleTimeToLive: "0 millis",
}) {}

export const provided = Provided.toLayer(
  Effect.map(UiPlugin.provided, (features) => () => Stream.map(features, (names) => [...names])),
);

const viewName = (type: string) => `pico/conversation-ui/row/${type}`;

// A row's view comes from the window's context, where any plugin may provide it, and RowListView
// renders one only when Provided names it, so the list requires none of them.
const viewOf = (type: string) =>
  RowView(type) as unknown as Feature.Service<never, { readonly row: Row }, never>;

// Feature.render fails the list when no plugin provides the row's RowView, so a row whose view
// nobody provides shows as one line of text instead.
export const RowListView = Html.component({
  name: "RowList",
  props: RowList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { provided: { query: Provided, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.provided, {
      onInitial: () => h.p("Loading…"),
      onFailure: () => h.p("Loading…"),
      onSuccess: ({ value }) =>
        h.ol.style({ listStyle: "none", padding: "0", margin: "0" }).children(
          h.props.rows.map((row) => {
            const key = `${row.type} ${row.key}`;
            const text = () => h.p(textOf(row));
            return h.li
              .key(key)
              .attr("data-type", row.type)
              .children(
                value.includes(viewName(row.type))
                  ? viewOf(row.type).render(h, { key, props: { row }, fallback: text })
                  : text(),
              );
          }),
        ),
    }),
});
