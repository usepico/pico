import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ExecutionPage } from "@usepico/automation-ui/api";
import { Conversation, duration } from "@usepico/conversation-ui/api";
import { type Job, JobId } from "@usepico/jobs/api";
import { SessionsApi } from "@usepico/sessions/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, icon, Layout } from "@usepico/ui/client";
import { PanelEvent } from "@usepico/composer-ui/api";
import { TrayPanel } from "../api.ts";
import { arrange, kindOf, narrowWidth } from "../rows.ts";
import { peekOver } from "./peek.ts";
import { Pending } from "./pending.ts";
import styles from "./tray.module.css";
import { failedLine } from "./words.ts";

const Message = UiSchema.TaggedEnum({
  Pressed: { job: JobId },
  Entered: { job: JobId, kind: Schema.Literals(["child", "execution"]) },
  Resolved: { job: JobId, session: Schema.NullOr(SessionId) },
  FailedResolve: { job: JobId, message: Schema.String },
  Toggled: {},
  Measured: { narrow: Schema.Boolean },
  Ticked: { now: Schema.Int },
});

const Model = Schema.Struct({
  unfolded: Schema.Boolean,
  opened: Schema.Array(JobId),
  narrow: Schema.Boolean,
  now: Schema.Int,
  problems: Schema.Record(Schema.String, Schema.String),
});

const Measure = Mount.makeStream("pico/jobs-ui/Measure", {}, (root: HTMLElement) =>
  Stream.callback<typeof Message.Type>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const watch = new ResizeObserver((entries) => {
          const width = entries.at(-1)?.contentRect.width;
          if (width !== undefined)
            Queue.offerUnsafe(queue, Message.Measured({ narrow: width <= narrowWidth }));
        });
        watch.observe(root);
        return watch;
      }),
      (watch) => Effect.sync(() => watch.disconnect()),
    ),
  ),
);

const viewOver = (daemon: typeof Daemon.Service) => {
  const Peek = peekOver(daemon);
  const Resolve = Command.make("pico/jobs-ui/Resolve", { args: { job: JobId } }, ({ job }) =>
    daemon.call(SessionsApi.actions.child, { job }).pipe(
      Effect.match({
        onSuccess: (session) => Message.Resolved({ job, session }),
        onFailure: (failed) =>
          Message.FailedResolve({ job, message: failedLine("open the session", failed) }),
      }),
    ),
  );

  return Html.component({
    name: "JobsTray",
    props: TrayPanel.props,
    model: Model,
    message: Message,
    events: PanelEvent,
    queries: { pending: { query: Pending, args: ({ props }) => ({ session: props.session }) } },
  }).make({
    init: () => ({ unfolded: false, opened: [], narrow: false, now: 0, problems: {} }),
    update: {
      Pressed: ($, { job }) =>
        $.evolve({
          opened: (opened) =>
            opened.includes(job) ? opened.filter((id) => id !== job) : [...opened, job],
        }),
      Entered: ($, { job, kind }) =>
        kind === "execution"
          ? $.run(Layout.open(ExecutionPage, { execution: job }, { where: "beside" }))
          : $.evolve({ problems: ({ [job]: _gone, ...rest }) => rest }).run(Resolve.make({ job })),
      Resolved: ($, { session }) =>
        session === null
          ? $.model
          : $.run(Layout.open(Conversation, { session }, { where: "beside" })),
      FailedResolve: ($, { job, message }) =>
        $.evolve({ problems: (problems) => ({ ...problems, [job]: message }) }),
      Toggled: ($) =>
        $.evolve({ unfolded: (was) => !was, opened: (opened) => ($.model.unfolded ? [] : opened) }),
      Measured: ($, { narrow }) => $.evolve({ narrow: () => narrow }),
      Ticked: ($, { now }) => $.evolve({ now: () => now }),
    },
    subscriptions: ({ queries }) => {
      const running = Option.getOrElse(AsyncResult.value(queries.pending), () => []).some(
        ({ state }) => state === "running",
      );
      return [
        Subscription.make(
          "start",
          Stream.fromEffect(Clock.currentTimeMillis).pipe(
            Stream.map((now) => Message.Ticked({ now })),
          ),
        ),
        running
          ? Subscription.make(
              "clock",
              Stream.fromEffect(Clock.currentTimeMillis).pipe(
                Stream.repeat(Schedule.spaced("1 second")),
                Stream.map((now) => Message.Ticked({ now })),
              ),
            )
          : null,
      ];
    },
    view: (h, { unfolded, opened, narrow, now, problems }) => {
      const jobs: ReadonlyArray<Job> = Option.getOrElse(
        AsyncResult.value(h.queries.pending),
        () => [],
      ).filter(({ state }) => state === "running");
      const root = h.div.class(styles.root).onMount(Measure());
      if (jobs.length === 0) return root;
      const { rows, line } = arrange(jobs, { unfolded, opened, narrow });
      return root.attr("data-narrow", narrow ? "" : undefined).children(
        h.section
          .class(styles.tray)
          .attr("aria-label", "Running jobs")
          .children(
            h.div
              .class(styles.list)
              .attr("data-testid", "jobs-ui/list")
              .children(
                ...rows.map((job) => {
                  const kind = kindOf(job.owner);
                  const entered = kind === "child" || kind === "execution" ? kind : null;
                  const inPlace = entered === null;
                  const open = opened.includes(job.id);
                  return h.div
                    .key(job.id)
                    .class(styles.job)
                    .attrs({ "data-testid": "jobs-ui/job", "data-job": job.id })
                    .attr("data-open", inPlace && open ? "" : undefined)
                    .children(
                      h.button
                        .class(styles.line)
                        .attrs({
                          type: "button",
                          "aria-expanded": inPlace ? (open ? "true" : "false") : undefined,
                        })
                        .on(
                          "click",
                          entered === null
                            ? Message.Pressed({ job: job.id })
                            : Message.Entered({ job: job.id, kind: entered }),
                        )
                        .children(
                          h.span.class(styles.mark),
                          h.b.children(job.title),
                          h.time.children(duration(now - job.started)),
                          icon(
                            h,
                            inPlace ? (open ? "chevron-up" : "chevron-down") : "chevron-right",
                            styles.icon,
                          ),
                        ),
                      inPlace &&
                        open &&
                        Peek(h, {
                          key: job.id,
                          props: { session: h.props.session, job: job.id, live: kind === "shell" },
                        }),
                      problems[job.id] !== undefined &&
                        h.p.class(styles.problem).attr("role", "alert").children(problems[job.id]),
                    );
                }),
              ),
            line !== null &&
              h.button
                .class(styles.line, styles.summary)
                .attrs({ type: "button", "aria-expanded": unfolded ? "true" : "false" })
                .on("click", Message.Toggled())
                .children(
                  h.b.children(line),
                  icon(h, unfolded ? "chevron-down" : "chevron-up", styles.icon),
                ),
          ),
      );
    },
  });
};

export const tray = Layer.unwrap(
  Effect.map(Daemon, (daemon) => TrayPanel.toLayer(viewOver(daemon))),
);
