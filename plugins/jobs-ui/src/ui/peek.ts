import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { ShellApi } from "@usepico/shell/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, WatchShown } from "@usepico/ui/client";
import styles from "./tray.module.css";
import { failedLine } from "./words.ts";

const Message = UiSchema.TaggedEnum({
  Shown: { shown: Schema.Boolean },
  Tailed: { command: Schema.optionalKey(Schema.String), lines: Schema.Array(Schema.String) },
  PressedStop: {},
  Stopped: {},
  FailedStop: { message: Schema.String },
});

const Model = Schema.Struct({
  shown: Schema.Boolean,
  command: Schema.NullOr(Schema.String),
  lines: Schema.NullOr(Schema.Array(Schema.String)),
  stopping: Schema.Boolean,
  problem: Schema.NullOr(Schema.String),
});

export const peekOver = (daemon: typeof Daemon.Service) => {
  const Stop = Command.make(
    "pico/jobs-ui/Stop",
    { args: { session: SessionId, job: JobId } },
    ({ session, job }) =>
      daemon.call(JobsApi.actions.cancel, { session, job }).pipe(
        Effect.match({
          onSuccess: () => Message.Stopped(),
          onFailure: (failed) => Message.FailedStop({ message: failedLine("stop", failed) }),
        }),
      ),
  );

  return Html.component({
    name: "JobPeek",
    props: Schema.Struct({ session: SessionId, job: JobId, live: Schema.Boolean }),
    model: Model,
    message: Message,
  }).make({
    init: () => ({ shown: false, command: null, lines: null, stopping: false, problem: null }),
    update: {
      Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
      Tailed: ($, { command, lines }) =>
        $.evolve({ command: (before) => command ?? before, lines: () => lines }),
      PressedStop: ($) => {
        if ($.model.stopping) return $.model;
        return $.evolve({ stopping: () => true, problem: () => null }).run(
          Stop.make({ session: $.props.session, job: $.props.job }),
        );
      },
      Stopped: ($) => $.model,
      FailedStop: ($, { message }) => $.evolve({ stopping: () => false, problem: () => message }),
    },
    subscriptions: ({ props: { job, live }, model: { shown } }) => [
      live && shown
        ? Subscription.make("tail", [job], () =>
            daemon.subscribe(ShellApi.actions.tail, { job }).pipe(
              Stream.map((item) => Message.Tailed(item)),
              Stream.catch(() => Stream.empty),
            ),
          )
        : null,
    ],
    view: (h, { command, lines, stopping, problem }) =>
      h.div
        .class(styles.peek)
        .onMount(WatchShown().pipe(Mount.map((shown) => Message.Shown({ shown }))))
        .children(
          command !== null &&
            h.div
              .class(styles.command)
              .attrs({ role: "region", "aria-label": "Command", tabindex: "0" })
              .children(h.code.children(command)),
          h.props.live &&
            h.div
              .class(styles.tail)
              .attrs({ role: "group", "aria-label": "Latest output" })
              .children(
                lines === null
                  ? h.p.children("Loading…")
                  : lines.length === 0
                    ? h.p.children("No output yet")
                    : lines.map((line, at) =>
                        h.p
                          .key(`${at}`)
                          .attr("data-testid", "jobs-ui/output-line")
                          .children(line === "" ? " " : line),
                      ),
              ),
          problem !== null && h.p.class(styles.problem).attr("role", "alert").children(problem),
          h.div.class(styles.actions).children(
            h.button
              .class(styles.stop)
              .attrs({ type: "button", "aria-disabled": stopping ? "true" : undefined })
              .on("click", Message.PressedStop())
              .children(stopping ? "Stopping" : "Stop"),
          ),
        ),
  });
};
