import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { Conversation, ConversationUi, Row } from "../api.ts";
import { seedRows, withEntries } from "../rows.ts";
import { RowListView } from "./row-list.ts";
import { newUlid } from "./ulid.ts";

export class Rows extends Query.StreamService<Rows>()("pico/conversation-ui/Rows", {
  args: { session: SessionId },
  success: Schema.Array(Row),
  error: Schema.String,
}) {}

export class Send extends Command.Service<Send>()("pico/conversation-ui/Send", {
  args: { session: SessionId, id: InputId, text: Schema.String },
  success: Schema.Void,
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

export const send = Send.toLayer(
  Daemon.useSync(
    (daemon) =>
      (input: { readonly session: SessionId; readonly id: InputId; readonly text: string }) =>
        daemon.call(LoopApi.actions.send, input).pipe(
          Effect.mapError(failedText),
          Effect.flatMap((sent) =>
            sent._tag === "NoSession" ? Effect.fail(`no session ${input.session}`) : Effect.void,
          ),
        ),
  ),
);

const Unsent = Schema.Struct({ id: InputId, text: Schema.String, reason: Schema.String });

const ConversationMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Prepared: { id: InputId, text: Schema.String },
  Sent: {},
  FailedSend: { id: InputId, text: Schema.String, reason: Schema.String },
  Retried: { id: InputId },
  Discarded: { id: InputId },
});

const NewInputId = Command.make(
  "pico/conversation-ui/NewInputId",
  { args: { text: Schema.String } },
  ({ text }) =>
    newUlid.pipe(Effect.map((id) => ConversationMessage.Prepared({ id: InputId.make(id), text }))),
);

// A retry sends the same id, so pico/loop/send records a message the daemon got before the failure
// once.
const sendOf = (session: SessionId, id: InputId, text: string) =>
  Send.make({ session, id, text }).pipe(
    Command.match({
      onSuccess: () => ConversationMessage.Sent(),
      onFailure: (reason) => ConversationMessage.FailedSend({ id, text, reason }),
    }),
  );

export const ConversationView = Html.component({
  name: "Conversation",
  props: Conversation.props,
  model: Schema.Struct({ draft: Schema.String, unsent: Schema.Array(Unsent) }),
  message: ConversationMessage,
  queries: { rows: { query: Rows, args: ($) => ({ session: $.props.session }) } },
}).make({
  init: () => ({ draft: "", unsent: [] }),
  update: {
    Typed: ($, { text }) => $.evolve({ draft: text }),
    Submitted: ($) => {
      const text = $.model.draft;
      if (text.trim() === "") return $.model;
      return $.evolve({ draft: "" }).run(NewInputId.make({ text }));
    },
    Prepared: ($, { id, text }) => $.run(sendOf($.props.session, id, text)),
    Sent: ($) => $.model,
    FailedSend: ($, unsent) =>
      $.evolve({
        unsent: (list) => [...list.filter(({ id }) => id !== unsent.id), unsent],
      }),
    Retried: ($, { id }) => {
      const unsent = $.model.unsent.find((each) => each.id === id);
      if (unsent === undefined) return $.model;
      return $.evolve({ unsent: (list) => list.filter((each) => each.id !== id) }).run(
        sendOf($.props.session, id, unsent.text),
      );
    },
    Discarded: ($, { id }) => $.evolve({ unsent: (list) => list.filter((each) => each.id !== id) }),
  },
  view: (h, model) =>
    h.section
      .attr("aria-label", `Session ${h.props.session}`)
      .style({ display: "flex", flexDirection: "column", height: "100%" })
      .children(
        h.div
          .attr("aria-label", "Conversation")
          .style({
            flex: "1",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column-reverse",
            padding: "0.5rem",
          })
          .children(
            AsyncResult.match(h.queries.rows, {
              onInitial: () => h.p("Loading…"),
              onFailure: ({ cause }) =>
                h.p
                  .attr("role", "alert")
                  .children(`The conversation could not be loaded: ${String(cause)}`),
              onSuccess: ({ value }) => RowListView(h, { key: "rows", props: { rows: value } }),
            }),
          ),
        ...model.unsent.map(({ id, text, reason }) =>
          h.div
            .key(id)
            .attr("aria-label", "Unsent message")
            .style({ padding: "0 0.5rem" })
            .children(
              h.p.attr("role", "alert").children(`Sending failed: ${reason}`),
              h.p.style({ whiteSpace: "pre-wrap", margin: "0.25rem 0" }).children(text),
              h.button
                .attr("type", "button")
                .on("click", ConversationMessage.Retried({ id }))
                .children("Retry"),
              " ",
              h.button
                .attr("type", "button")
                .on("click", ConversationMessage.Discarded({ id }))
                .children("Discard"),
            ),
        ),
        h.form
          .on("submit", ConversationMessage.Submitted())
          .style({ display: "flex", gap: "0.5rem", padding: "0.5rem" })
          .children(
            h.textarea
              .attr("aria-label", "Message")
              .attr("rows", "3")
              .style({ flex: "1" })
              .value(model.draft)
              .on("input", ({ value }) => ConversationMessage.Typed({ text: value }))
              .on(
                "keydown",
                ({ key, shift, composing }) =>
                  key === "Enter" && !shift && !composing
                    ? ConversationMessage.Submitted()
                    : undefined,
                { preventDefault: true },
              ),
            h.button.attr("type", "submit").children("Send"),
          ),
      ),
});
