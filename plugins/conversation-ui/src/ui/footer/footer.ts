import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { tailSeq } from "@usepico/ui/client";
import { ConversationUi, Footer, FooterView, type Row, RowFooter, rowTypes } from "../../api.ts";
import { SlotOf } from "../rows/slot.ts";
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
    return Option.map(decodeText(row.data), (data) => ({
      ...data,
      under: undefined,
    }));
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
  queries: {
    items: { query: FooterList, args: () => ({}) },
    slot: { query: SlotOf, args: ({ props }) => ({ session: props.session }) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { session, row } = h.props;
    const seq = row.seqs[0];
    const text = footerOf(row);
    if (seq === undefined || Option.isNone(text)) return h.span;
    const { text: source, at, last, under } = text.value;
    const itemProps = { session, seq, text: source, at, last };
    // The composer of a slot draws the row of this message itself, its pager included.
    const held = Option.getOrNull(AsyncResult.value(h.queries.slot));
    if (under === "message" && held?.from === seq && held.row) return h.span;
    const pending = AsyncResult.isInitial(h.queries.items);
    const listed = AsyncResult.getOrElse(h.queries.items, () => []);
    const items = listed.filter((item) => item.under === under);
    const pagers = under === "message" ? listed.filter((item) => item.under === "pager") : [];
    const pagerDiv =
      pagers.length === 0
        ? null
        : h.div
            .class(styles.footer)
            .attrs({
              "data-testid": "conversation-ui/message-pager",
              "data-footer": "pager",
            })
            .children(
              pagers.map(({ type }) =>
                FooterView(type).render(h, {
                  key: type,
                  props: itemProps,
                  fallback: () => h.span,
                }),
              ),
            );
    if (under === "message" && items.length === 0 && !pending)
      return pagerDiv === null
        ? h.span
        : h.div.class(styles.owner).attr("data-footer", "owner").children(pagerDiv);
    const footer = h.div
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
            props: itemProps,
            fallback: () => h.span,
          }),
        ),
      );
    return pagerDiv === null
      ? footer
      : h.div.class(styles.owner).attr("data-footer", "owner").children(footer, pagerDiv);
  },
});

// The pager that ends a conversation whose last message was taken back and not replaced, so that version 1 can
// be reached again. It has no message to stand under, and asks for its pager by tailSeq.
export const TailFooterView = Html.component({
  name: "TailFooter",
  props: Schema.Struct({ session: SessionId }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { items: { query: FooterList, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { session } = h.props;
    const pagers = AsyncResult.getOrElse(h.queries.items, () => []).filter(
      (item) => item.under === "pager",
    );
    return h.div
      .class(styles.tail)
      .attr("data-testid", "conversation-ui/tail-pager")
      .children(
        pagers.map(({ type }) =>
          FooterView(type).render(h, {
            key: type,
            props: { session, seq: tailSeq, text: "", at: 0, last: false },
            fallback: () => h.span,
          }),
        ),
      );
  },
});
