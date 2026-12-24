import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import { Probe, WriteProbe } from "../api.ts";

const ShellMessage = UiSchema.TaggedEnum({
  ClickedWriteProbe: {},
  SucceededWriteProbe: {},
  FailedWriteProbe: { reason: Schema.String },
});

const stateView = (h: Html.H<typeof ShellMessage.Type>, state: ConnectionState) => {
  switch (state._tag) {
    case "Connecting":
      return [h.p.attr("role", "status").children("Connecting…")];
    case "Connected":
      return [
        h.p.attr("role", "status").children("Connected"),
        state.port !== undefined && h.p(`pico/server on port ${state.port}`),
      ];
    case "Disconnected":
      return [h.p.attr("role", "status").children("Disconnected"), h.p(state.reason)];
  }
};

export const Shell = Html.component({
  name: "Shell",
  model: Schema.Struct({ writeFailure: Schema.NullOr(Schema.String) }),
  message: ShellMessage,
  queries: {
    connection: { query: ConnectionStatus, args: () => ({}) },
    probe: { query: Probe, args: () => ({}) },
  },
}).make({
  init: () => ({ writeFailure: null }),
  update: {
    ClickedWriteProbe: ($) =>
      $.run(
        WriteProbe.make().pipe(
          Command.match({
            onSuccess: () => ShellMessage.SucceededWriteProbe(),
            onFailure: (reason) => ShellMessage.FailedWriteProbe({ reason }),
          }),
        ),
      ),
    SucceededWriteProbe: ($) => $.evolve({ writeFailure: null }),
    FailedWriteProbe: ($, { reason }) => $.evolve({ writeFailure: reason }),
  },
  view: (h, model) =>
    h.main(
      h.section.attr("aria-label", "pico/server").children(
        AsyncResult.match(h.queries.connection, {
          onInitial: () => stateView(h, { _tag: "Connecting" }),
          onFailure: () => stateView(h, { _tag: "Connecting" }),
          onSuccess: ({ value }) => stateView(h, value),
        }),
      ),
      h.section.attr("aria-label", "Device storage").children(
        h.p(
          "probe: ",
          AsyncResult.match(h.queries.probe, {
            onInitial: () => "…",
            onFailure: (failure) =>
              `unreadable (${Option.getOrElse(AsyncResult.error(failure), () => "an unexpected error")})`,
            onSuccess: ({ value }) => value ?? "not set",
          }),
        ),
        h.button.on("click", ShellMessage.ClickedWriteProbe()).children("Write a new probe"),
        model.writeFailure !== null &&
          h.p.attr("role", "alert").children(`Writing the probe failed: ${model.writeFailure}`),
      ),
    ),
});
