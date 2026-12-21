import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Entry, SessionId } from "@usepico/transcript/api";
import { type Row, rowOf } from "./chat.ts";
import { SessionChat } from "./features.ts";

export class Transcript extends Query.StreamService<Transcript>()("pico/sessions/Transcript", {
  args: { session: SessionId },
  success: Schema.Array(Entry),
  error: Schema.String,
}) {}

export class Send extends Command.Service<Send>()("pico/sessions/Send", {
  args: { session: SessionId, text: Schema.String },
  success: Schema.Void,
  error: Schema.String,
}) {}

export const ChatMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Sent: {},
  FailedSend: { text: Schema.String, reason: Schema.String },
});

const entryItem = (h: Html.H<typeof ChatMessage.Type>, entry: Entry) => {
  const row: Row = rowOf(entry);
  const item = h.li.key(String(entry.seq)).attr("data-seq", String(entry.seq));
  switch (row._tag) {
    case "Input":
      return item
        .attr("data-kind", "input")
        .children(
          h.strong(row.label),
          h.p.style({ whiteSpace: "pre-wrap", margin: "0.25rem 0" }).children(row.text),
        );
    case "Reply":
      return item
        .attr("data-kind", "reply")
        .children(
          h.strong("Agent"),
          row.text !== "" &&
            h.p.style({ whiteSpace: "pre-wrap", margin: "0.25rem 0" }).children(row.text),
          ...row.calls.map((name) =>
            h.p.style({ opacity: "0.7", margin: "0" }).children(`Called ${name}`),
          ),
        );
    case "Kind":
      return item.attr("data-kind", row.kind).style({ opacity: "0.6" }).children(h.code(row.kind));
  }
};

export const Chat = Html.component({
  name: "SessionChat",
  props: SessionChat.props,
  model: Schema.Struct({ draft: Schema.String, failure: Schema.NullOr(Schema.String) }),
  message: ChatMessage,
  queries: { transcript: { query: Transcript, args: ($) => ({ session: $.props.session }) } },
}).make({
  init: () => ({ draft: "", failure: null }),
  update: {
    Typed: ($, { text }) => $.evolve({ draft: text }),
    Submitted: ($) => {
      const text = $.model.draft;
      if (text.trim() === "") return $.model;
      return $.evolve({ draft: "", failure: null }).run(
        Send.make({ session: $.props.session, text }).pipe(
          Command.match({
            onSuccess: () => ChatMessage.Sent(),
            onFailure: (reason) => ChatMessage.FailedSend({ text, reason }),
          }),
        ),
      );
    },
    Sent: ($) => $.model,
    FailedSend: ($, { text, reason }) =>
      $.evolve({ draft: (draft) => (draft === "" ? text : draft), failure: reason }),
  },
  view: (h, model) =>
    h.section
      .attr("aria-label", `Session ${h.props.session}`)
      .style({ display: "flex", flexDirection: "column", height: "100%" })
      .children(
        h.div
          .style({ flex: "1", overflowY: "auto", display: "flex", flexDirection: "column-reverse" })
          .children(
            AsyncResult.match(h.queries.transcript, {
              onInitial: () => h.p("Loading…"),
              onFailure: ({ cause }) =>
                h.p
                  .attr("role", "alert")
                  .children(`The transcript could not be loaded: ${String(cause)}`),
              onSuccess: ({ value }) =>
                h.ol
                  .attr("aria-label", "Transcript")
                  .style({ listStyle: "none", padding: "0.5rem", margin: "0" })
                  .children(value.map((entry) => h.lazy(entryItem, entry))),
            }),
          ),
        model.failure !== null &&
          h.p.attr("role", "alert").children(`Sending failed: ${model.failure}`),
        h.form
          .on("submit", ChatMessage.Submitted())
          .style({ display: "flex", gap: "0.5rem", padding: "0.5rem" })
          .children(
            h.textarea
              .attr("aria-label", "Message")
              .attr("rows", "3")
              .style({ flex: "1" })
              .value(model.draft)
              .on("input", ({ value }) => ChatMessage.Typed({ text: value }))
              .on(
                "keydown",
                ({ key, shift, composing }) =>
                  key === "Enter" && !shift && !composing ? ChatMessage.Submitted() : undefined,
                { preventDefault: true },
              ),
            h.button.attr("type", "submit").children("Send"),
          ),
      ),
});
