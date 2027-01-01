import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { ConversationUi, Footer, FooterView, type Row, RowFooter, rowTypes } from "../../api.ts";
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

const Said = Schema.Struct({ text: Schema.String, at: Schema.Finite });

const decodeText = Schema.decodeUnknownOption(Text);
const decodeSaid = Schema.decodeUnknownOption(Said);

interface FooterOf {
  readonly text: string;
  readonly at: number;
  readonly last: boolean;
  readonly under: "message" | undefined;
}

// What the items under a row get: an assistant text, or a message of the user, which is never the last text.
const footerOf = (row: Row): Option.Option<FooterOf> => {
  if (row.type === rowTypes.assistant)
    return Option.map(decodeText(row.data), (data) => ({ ...data, under: undefined }));
  if (row.type === rowTypes.user)
    return Option.map(decodeSaid(row.data), (data) => ({
      ...data,
      last: false,
      under: "message",
    }));
  return Option.none();
};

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
    const text = footerOf(row);
    if (seq === undefined || Option.isNone(text)) return h.span;
    const { text: source, at, last, under } = text.value;
    const pending = AsyncResult.isInitial(h.queries.items);
    const items = AsyncResult.getOrElse(h.queries.items, () => []).filter(
      (item) => item.under === under,
    );
    if (under === "message" && items.length === 0 && !pending) return h.span;
    return h.div
      .class(styles.footer)
      .attrs({
        "data-testid":
          under === "message" ? "conversation-ui/message-footer" : "conversation-ui/row-footer",
        "data-footer": under === "message" ? "message" : last ? "last" : "earlier",
        "data-pending": pending ? "" : undefined,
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
