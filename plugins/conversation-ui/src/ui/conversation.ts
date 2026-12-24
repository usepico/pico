import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { EntriesFailed } from "@usepico/ui/client";
import { Conversation, ConversationUi, Row } from "../api.ts";
import { seedRows } from "../rows.ts";
import styles from "./conversation.module.css";
import { HeldEntries } from "./held-entries.ts";
import { RowListView } from "./row-list.ts";

class Rows extends Query.StreamService<Rows>()("pico/conversation-ui/Rows", {
  args: { session: SessionId },
  success: Schema.Array(Row),
  error: EntriesFailed,
}) {}

// The session's entries as seed rows, run through the rows hook each time entries arrive, each time
// the content of a steps row does, and each time the UI plugins change.
export const rows = Rows.toLayer(
  Effect.gen(function* () {
    const held = yield* HeldEntries;
    const runRows = yield* ConversationUi.hooks.rows.runner;
    return ({ session }: { readonly session: SessionId }) =>
      runRows(Stream.map(held.of(session), seedRows));
  }),
);

export const ConversationView = Html.component({
  name: "Conversation",
  props: Conversation.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { rows: { query: Rows, args: ($) => ({ session: $.props.session }) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { rows } = h.queries;
    const deleted = Option.exists(AsyncResult.error(rows), ({ _tag }) => _tag === "Deleted");
    const notLoaded = (why: string) =>
      h.p
        .class(styles.alert)
        .attr("role", "alert")
        .children(`The conversation could not be loaded: ${why}`);
    return h.section
      .class(styles.conversation)
      .attr("aria-label", `Session ${h.props.session}`)
      .children(
        h.div
          .class(styles.scroller)
          .attr("aria-label", "Conversation")
          .children(
            AsyncResult.matchWithError(rows, {
              onInitial: () => h.p.class(styles.status).children("Loading…"),
              onError: (failed) =>
                failed._tag === "Deleted"
                  ? h.p
                      .class(styles.status)
                      .attr("role", "status")
                      .children("This session was deleted.")
                  : notLoaded(failed.message),
              onDefect: (defect) => notLoaded(String(defect)),
              onSuccess: ({ value }) => RowListView(h, { key: "rows", props: { rows: value } }),
            }),
          ),
        !deleted &&
          Composer.render(h, {
            key: "composer",
            props: { session: h.props.session },
            fallback: () => h.p.class(styles.status).children("The message field is not available"),
          }),
      );
  },
});
