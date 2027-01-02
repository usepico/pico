import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { PausedIds } from "./paused-ids.ts";
import styles from "./paused-line.module.css";

const Message = UiSchema.TaggedEnum({
  Pressed: {},
  Stopped: { problem: Schema.NullOr(Schema.String) },
});

export class StopPaused extends Command.Service<StopPaused>()("pico/conversation-ui/StopPaused", {
  args: { session: SessionId },
  success: Schema.NullOr(Schema.String),
}) {}

export const stopPaused = StopPaused.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }) =>
        daemon.call(LoopApi.actions.interrupt, { session }).pipe(
          Effect.match({
            onSuccess: () => null,
            onFailure: (failed) =>
              `Stopping failed: ${failed._tag === "Failed" ? failed.message : failed.reason}`,
          }),
        ),
  ),
);

// The end of a conversation whose run waits for the person's message. Stopping ends the run, and then
// the session is no longer paused, so the line goes with the next list.
export const PausedLine = Html.component({
  name: "PausedLine",
  props: Schema.Struct({ session: SessionId }),
  model: Schema.Struct({ problem: Schema.NullOr(Schema.String) }),
  message: Message,
  queries: { paused: { query: PausedIds, args: () => ({}) } },
}).make({
  init: () => ({ problem: null }),
  update: {
    Pressed: ($) =>
      $.set({ problem: null }).run(
        StopPaused.make({ session: $.props.session }).pipe(
          Command.map((problem) => Message.Stopped({ problem })),
        ),
      ),
    Stopped: ($, { problem }) => $.set({ problem }),
  },
  view: (h, { problem }) => {
    const paused = Option.getOrElse(
      AsyncResult.value(h.queries.paused),
      (): ReadonlyArray<SessionId> => [],
    ).includes(h.props.session);
    if (!paused) return h.div;
    return h.div
      .class(styles.paused)
      .attr("data-testid", "conversation-ui/paused")
      .children(
        h.p
          .class(styles.line)
          .attr("role", "status")
          .children(
            h.span.children("Paused. Send a message to go on."),
            h.button
              .class(styles.stop)
              .attr("type", "button")
              .on("click", Message.Pressed())
              .children("Stop"),
          ),
        problem !== null && h.p.class(styles.problem).attr("role", "alert").children(problem),
      );
  },
});
