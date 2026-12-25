import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";

const strip = (h: Html.H<never>, state: ConnectionState) => {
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

// The strip under the bar, which says why the pages are not live and is empty while they are.
export const Status = Html.component({
  name: "Status",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { connection: { query: ConnectionStatus, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.connection, {
      onInitial: () => strip(h, { _tag: "Connecting" }),
      onFailure: () => strip(h, { _tag: "Connecting" }),
      onSuccess: ({ value }) => strip(h, value),
    }),
});
