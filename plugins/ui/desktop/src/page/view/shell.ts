import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";

const lineOf = (state: ConnectionState) => {
  switch (state._tag) {
    case "Connecting":
      return "Connecting…";
    case "Connected":
      return undefined;
    case "Disconnected":
      return `Disconnected: ${state.reason}`;
  }
};

// The line at the end of the strip, whose element is #root, which has role="status". It is empty
// while connected. Its CSS keeps the line hidden for the first second after it appears, so that a
// quick restart does not flash it, and it stays one element from connecting to disconnected so that
// the second does not start over.
export const Shell = Html.component({
  name: "Shell",
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { connection: { query: ConnectionStatus, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const line = AsyncResult.match(h.queries.connection, {
      onInitial: () => lineOf({ _tag: "Connecting" }),
      onFailure: () => lineOf({ _tag: "Connecting" }),
      onSuccess: ({ value }) => lineOf(value),
    });
    return line === undefined
      ? h.span
      : h.span.class("pico-connection-line").attr("title", line).children(line);
  },
});
