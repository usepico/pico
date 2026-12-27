import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as Html from "effect/ui/html/Html";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, Entries } from "@usepico/ui/client";
import { Answer, AskApi } from "../api.ts";
import { openAsk } from "../open.ts";
import { Message } from "./state.ts";
import { keepOnly, load, save, Stored } from "./stored.ts";

// The open ask of the session and what the device kept of it, each time the session's entries
// change it.
export const Watch = Mount.makeStream(
  "pico/ask/Watch",
  { args: { session: SessionId } },
  (_element, { session }) =>
    Stream.unwrap(Entries.useSync((entries) => entries.of(session))).pipe(
      Stream.map((entries) => ({
        ask: openAsk(entries),
        newest: entries.reduce((most, { seq }) => Math.max(most, seq), 0),
      })),
      Stream.changesWith((before, after) => before.ask?.seq === after.ask?.seq),
      Stream.map(({ ask, newest }) => {
        keepOnly(session, ask?.seq ?? null, newest);
        return Message.Opened({ ask, stored: ask === null ? null : load(session, ask.seq) });
      }),
      Stream.catch(() => Stream.make(Message.Opened({ ask: null, stored: null }))),
    ),
);

export const Question = Html.ref("Question", "h2");

export const focusQuestion = () => HtmlCommand.focus(Question, () => Component.noop);

// The browser's own, which the types this package is checked with leave out.
interface Focused {
  readonly matches: (selector: string) => boolean;
  readonly closest: (selector: string) => unknown;
}
const focused = () =>
  (globalThis as unknown as { readonly document: { readonly activeElement: Focused | null } })
    .document.activeElement;

// Where the focus is, to tell a card that takes a message field's place whether the field had it.
export const Probe = Command.make("pico/ask/Probe", {}, () =>
  Effect.sync(() => {
    const active = focused();
    return Message.Probed({
      field: active?.matches("[data-message-field]") ?? false,
      inside: active?.closest("[data-ask-card]") != null,
    });
  }),
);

export const Save = Command.make(
  "pico/ask/Save",
  { args: { session: SessionId, ask: Seq, stored: Stored } },
  ({ session, ask, stored }) =>
    Effect.sync(() => {
      save(session, ask, stored);
      return Component.noop;
    }),
);

const failedText = (failed: {
  readonly _tag: string;
  readonly message?: string;
  readonly reason?: string;
}) => `Not sent: ${failed.message ?? failed.reason ?? failed._tag}`;

export const sendOver = (daemon: typeof Daemon.Service) =>
  Command.make(
    "pico/ask/Send",
    { args: { session: SessionId, ask: Seq, answers: Schema.Array(Answer) } },
    ({ session, ask, answers }) =>
      daemon.call(AskApi.actions.answer, { session, ask, answers }).pipe(
        Effect.match({
          onSuccess: (sent) =>
            sent._tag === "Sent"
              ? Message.Delivered()
              : sent._tag === "Refused"
                ? Message.Refused({ message: sent.message })
                : Message.Refused({ message: "The session no longer exists." }),
          onFailure: (failed) => Message.Refused({ message: failedText(failed) }),
        }),
      ),
  );
