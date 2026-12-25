import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import { AskPairing, WhichPicoStatus } from "../api.ts";

const Message = UiSchema.TaggedEnum({ PressedPair: {} });

const strip = (h: Html.H<typeof Message.Type>, state: ConnectionState) => {
  switch (state._tag) {
    case "Connecting":
      return h.section
        .class("pico-status")
        .children(h.p.attr("role", "status").children("Connecting…"));
    case "Connected":
      return h.section;
    case "Disconnected":
      return h.section
        .class("pico-status")
        .children(h.p.attr("role", "status").children("Disconnected"), h.p(state.reason));
  }
};

const unpaired = (h: Html.H<typeof Message.Type>) =>
  h.section
    .class("pico-status")
    .children(
      h.p.attr("role", "status").children("This phone was unpaired"),
      h.p("pico no longer accepts it. The conversations it has stay here to read."),
      h.button.attr("type", "button").on("click", Message.PressedPair()).children("Pair again"),
    );

// The strip under the bar, which says why the pages are not live and is empty while they are.
export const Status = Html.component({
  name: "Status",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Message,
  queries: {
    connection: { query: ConnectionStatus, args: () => ({}) },
    pico: { query: WhichPicoStatus, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: { PressedPair: ($) => $.run(AskPairing.make().pipe(Command.asNoop)) },
  view: (h) =>
    Option.exists(AsyncResult.value(h.queries.pico), ({ _tag }) => _tag === "Unpaired")
      ? unpaired(h)
      : AsyncResult.match(h.queries.connection, {
          onInitial: () => strip(h, { _tag: "Connecting" }),
          onFailure: () => strip(h, { _tag: "Connecting" }),
          onSuccess: ({ value }) => strip(h, value),
        }),
});
