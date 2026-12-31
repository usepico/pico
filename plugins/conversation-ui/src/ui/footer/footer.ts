import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { ConversationUi, Footer, FooterView, RowFooter, rowTypes } from "../../api.ts";
import styles from "./footer.module.css";

class FooterList extends Query.StreamService<FooterList>()("pico/conversation-ui/Footer", {
  args: {},
  success: Schema.Array(Footer),
  error: Schema.Never,
}) {}

// The footer hook's value, run again each time the UI plugins change.
export const footerList = FooterList.toLayer(
  Effect.map(
    ConversationUi.hooks.footer.runner,
    (run) => () => run(Stream.succeed<ReadonlyArray<Footer>>([])),
  ),
);

const Text = Schema.Struct({
  text: Schema.String,
  at: Schema.Finite,
  last: Schema.Boolean,
});

const decodeText = Schema.decodeUnknownOption(Text);

export const RowFooterView = Html.component({
  name: "RowFooter",
  props: RowFooter.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { items: { query: FooterList, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { session, row } = h.props;
    const seq = row.seqs[0];
    const text = row.type === rowTypes.assistant ? decodeText(row.data) : Option.none();
    if (seq === undefined || Option.isNone(text)) return h.span;
    const { text: source, at, last } = text.value;
    const items = AsyncResult.getOrElse(h.queries.items, () => []);
    return h.div
      .class(styles.footer)
      .attrs({
        "data-testid": "conversation-ui/row-footer",
        "data-footer": last ? "last" : "earlier",
        "data-pending": AsyncResult.isInitial(h.queries.items) ? "" : undefined,
      })
      .children(
        items.map(({ type }) =>
          FooterView(type).render(h, {
            key: type,
            props: { session, seq, text: source, at, last },
            fallback: () => h.span,
          }),
        ),
      );
  },
});
