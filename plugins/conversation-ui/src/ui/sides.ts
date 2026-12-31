import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Seq, SessionId } from "@usepico/transcript/api";
import { ConversationUi, Row, Side, SideView } from "../api.ts";
import { WatchReading } from "./scroll/reading.ts";
import styles from "./sides.module.css";

class SideList extends Query.StreamService<SideList>()("pico/conversation-ui/Sides", {
  args: {},
  success: Schema.Array(Side),
  error: Schema.Never,
}) {}

// The sides hook's value, run again each time the UI plugins change.
export const sideList = SideList.toLayer(
  Effect.map(
    ConversationUi.hooks.sides.runner,
    (run) => () => run(Stream.succeed<ReadonlyArray<Side>>([])),
  ),
);

const SidesMessage = UiSchema.TaggedEnum({ Read: { at: Schema.NullOr(Seq) } });

// The reading position lives here and nowhere else, so that scrolling draws these strips again and
// never the rows.
export const Sides = Html.component({
  name: "Sides",
  props: Schema.Struct({ session: SessionId, rows: Schema.Array(Row) }),
  model: Schema.Struct({ at: Schema.NullOr(Seq) }),
  message: SidesMessage,
  queries: { items: { query: SideList, args: () => ({}) } },
}).make({
  init: () => ({ at: null }),
  update: { Read: ($, { at }) => $.set({ at }) },
  view: (h, { at }) => {
    const { session, rows } = h.props;
    const items = AsyncResult.getOrElse(h.queries.items, () => []);
    const place = (side: Side["side"]) =>
      h.div
        .class(styles.place)
        .attr("data-side", side)
        .children(
          items
            .filter((item) => item.side === side)
            .map(({ type }) =>
              SideView(type).render(h, {
                key: type,
                props: { session, side, at, rows },
                fallback: () => h.span,
              }),
            ),
        );
    const sides = h.div
      .class(styles.sides)
      .attr("data-sides", "")
      .children(place("left"), place("right"));
    return items.length === 0
      ? sides
      : sides.onMount(WatchReading().pipe(Mount.map((at) => SidesMessage.Read({ at }))));
  },
});
