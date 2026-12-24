import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { InputId, LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { Composer } from "../api.ts";
import styles from "./composer.module.css";

class Send extends Command.Service<Send>()("pico/composer-ui/Send", {
  args: { session: SessionId, id: InputId, text: Schema.String },
  success: Schema.Void,
  error: Schema.String,
}) {}

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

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

const ComposerMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Prepared: { id: InputId, text: Schema.String },
  Sent: {},
  FailedSend: { id: InputId, text: Schema.String, reason: Schema.String },
  Retried: { id: InputId },
  Discarded: { id: InputId },
});

const NewInputId = Command.make(
  "pico/composer-ui/NewInputId",
  { args: { text: Schema.String } },
  ({ text }) =>
    newUlid.pipe(Effect.map((id) => ComposerMessage.Prepared({ id: InputId.make(id), text }))),
);

// A retry sends the same id, so pico/loop/send records a message the daemon got before the failure
// once.
const sendOf = (session: SessionId, id: InputId, text: string) =>
  Send.make({ session, id, text }).pipe(
    Command.match({
      onSuccess: () => ComposerMessage.Sent(),
      onFailure: (reason) => ComposerMessage.FailedSend({ id, text, reason }),
    }),
  );

export const ComposerView = Html.component({
  name: "Composer",
  props: Composer.props,
  model: Schema.Struct({ draft: Schema.String, unsent: Schema.Array(Unsent) }),
  message: ComposerMessage,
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
    h.div.class(styles.root).children(
      ...model.unsent.map(({ id, text, reason }) =>
        h.div
          .key(id)
          .class(styles.unsent)
          .attr("aria-label", "Unsent message")
          .children(
            h.p.class(styles.alert).attr("role", "alert").children(`Sending failed: ${reason}`),
            h.p.class(styles.unsentText).children(text),
            h.button
              .class(styles.secondary)
              .attr("type", "button")
              .on("click", ComposerMessage.Retried({ id }))
              .children("Retry"),
            h.button
              .class(styles.secondary)
              .attr("type", "button")
              .on("click", ComposerMessage.Discarded({ id }))
              .children("Discard"),
          ),
      ),
      h.form
        .class(styles.composer)
        .on("submit", ComposerMessage.Submitted())
        .children(
          h.textarea
            .class(styles.field)
            .attr("aria-label", "Message")
            .attr("placeholder", "Message")
            .attr("rows", "2")
            .value(model.draft)
            .on("input", ({ value }) => ComposerMessage.Typed({ text: value }))
            .on(
              "keydown",
              ({ key, shift, composing }) =>
                key === "Enter" && !shift && !composing ? ComposerMessage.Submitted() : undefined,
              { preventDefault: true },
            ),
          h.button.class(styles.send).attr("type", "submit").children("Send"),
        ),
    ),
});
