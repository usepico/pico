import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { Conversation, ConversationUi, Row } from "../api.ts";
import { seedRows, withEntries } from "../rows.ts";
import styles from "./conversation.module.css";
import { RowListView } from "./row-list.ts";

class Rows extends Query.StreamService<Rows>()("pico/conversation-ui/Rows", {
  args: { session: SessionId },
  success: Schema.Array(Row),
  error: Schema.String,
}) {}

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

// The session's entries as seed rows, run through the rows hook each time an entry arrives and
// each time the UI plugins change.
export const rows = Rows.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const runRows = yield* ConversationUi.hooks.rows.runner;
    return ({ session }: { readonly session: SessionId }) =>
      runRows(
        daemon.subscribe(TranscriptApi.actions.follow, { session }).pipe(
          Stream.groupedWithin(1_000, "50 millis"),
          Stream.mapAccum(
            (): ReadonlyArray<Entry> => [],
            (held, entries) => {
              const next = withEntries(held, entries);
              return [next, next === held ? [] : [next]] as const;
            },
          ),
          // follow delivers nothing for a session with no entries yet.
          (shown) => Stream.concat(Stream.succeed<ReadonlyArray<Entry>>([]), shown),
          Stream.map(seedRows),
        ),
      ).pipe(Stream.mapError(failedText));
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
  view: (h) =>
    h.section
      .class(styles.conversation)
      .attr("aria-label", `Session ${h.props.session}`)
      .children(
        h.div
          .class(styles.scroller)
          .attr("aria-label", "Conversation")
          .children(
            AsyncResult.match(h.queries.rows, {
              onInitial: () => h.p.class(styles.status).children("Loading…"),
              onFailure: ({ cause }) =>
                h.p
                  .class(styles.alert)
                  .attr("role", "alert")
                  .children(`The conversation could not be loaded: ${String(cause)}`),
              onSuccess: ({ value }) => RowListView(h, { key: "rows", props: { rows: value } }),
            }),
          ),
        Composer.render(h, {
          key: "composer",
          props: { session: h.props.session },
          fallback: () => h.p.class(styles.status).children("The message field is not available"),
        }),
      ),
});
