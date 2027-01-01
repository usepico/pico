import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { PanelEvent } from "@usepico/composer-ui/api";
import { Conversation } from "@usepico/conversation-ui/api";
import { Job, JobId, JobsApi } from "@usepico/jobs/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { cancelEdit, Daemon, type DaemonFailed, Drafts, headOf, Layout } from "@usepico/ui/client";
import { EditingPanel } from "../api.ts";
import styles from "./editing.module.css";

export const startedAfter = (jobs: ReadonlyArray<Job>, input: Seq) =>
  jobs.filter(({ state, start }) => state === "running" && start >= input);

class EditedInput extends Query.StreamService<EditedInput>()("pico/rewind-ui/EditedInput", {
  args: { session: SessionId },
  success: Schema.NullOr(Seq),
}) {}

const editedInput = EditedInput.toLayer(
  Drafts.useSync(
    (drafts) =>
      ({ session }) =>
        drafts.all.pipe(
          Stream.map((all) => {
            const head = headOf(all, session);
            return all.find((draft) => draft.session === head)?.edit?.input ?? null;
          }),
          Stream.changes,
        ),
  ),
);

class Running extends Query.StreamService<Running>()("pico/rewind-ui/Running", {
  args: { session: SessionId },
  success: Schema.Array(Job),
  idleTimeToLive: "0 seconds",
}) {}

const running = Running.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }) =>
        daemon
          .subscribe(JobsApi.actions.pending, { session })
          .pipe(Stream.catch(() => Stream.never)),
  ),
);

class Cancel extends Command.Service<Cancel>()("pico/rewind-ui/Cancel", {
  args: { session: SessionId },
}) {}

const cancel = Cancel.toLayer(
  Drafts.useSync(
    (drafts) =>
      ({ session }) =>
        Effect.asVoid(drafts.update(session, cancelEdit)),
  ),
);

const Message = UiSchema.TaggedEnum({
  CancelPressed: {},
  Cancelled: {},
  StopPressed: { job: JobId },
  Stopped: { job: JobId },
  FailedStop: { job: JobId, message: Schema.String },
});

const Model = Schema.Struct({
  stopping: Schema.Array(JobId),
  problems: Schema.Record(Schema.String, Schema.String),
});

const failedLine = (failed: DaemonFailed) =>
  failed._tag === "Offline"
    ? `Could not stop: pico is not reachable (${failed.reason})`
    : `Could not stop: ${failed.message}`;

const barOver = (daemon: typeof Daemon.Service) => {
  const Stop = Command.make(
    "pico/rewind-ui/Stop",
    { args: { session: SessionId, job: JobId } },
    ({ session, job }) =>
      daemon.call(JobsApi.actions.cancel, { session, job }).pipe(
        Effect.match({
          onSuccess: () => Message.Stopped({ job }),
          onFailure: (failed) => Message.FailedStop({ job, message: failedLine(failed) }),
        }),
      ),
  );

  return Html.component({
    name: "RewindEditingBar",
    props: Schema.Struct({ session: SessionId, input: Seq }),
    model: Model,
    message: Message,
    queries: { running: { query: Running, args: ({ props }) => ({ session: props.session }) } },
  }).make({
    init: () => ({ stopping: [], problems: {} }),
    update: {
      CancelPressed: ($) =>
        $.run(
          Cancel.make({ session: $.props.session }).pipe(Command.map(() => Message.Cancelled())),
        ),
      // The bar goes with the edit, and the focus goes back to the message field.
      Cancelled: ($) =>
        $.run(Layout.open(Conversation, { session: $.props.session }, { where: "replace" })),
      StopPressed: ($, { job }) =>
        $.model.stopping.includes(job)
          ? $.model
          : $.evolve({
              stopping: (stopping) => [...stopping, job],
              problems: ({ [job]: _gone, ...rest }) => rest,
            }).run(Stop.make({ session: $.props.session, job })),
      Stopped: ($) => $.model,
      FailedStop: ($, { job, message }) =>
        $.evolve({
          stopping: (stopping) => stopping.filter((id) => id !== job),
          problems: (problems) => ({ ...problems, [job]: message }),
        }),
    },
    view: (h, { stopping, problems }) => {
      const jobs = startedAfter(
        Option.getOrElse(AsyncResult.value(h.queries.running), () => []),
        h.props.input,
      );
      return h.section
        .class(styles.bar)
        .attrs({ "aria-label": "Editing an earlier message", "data-testid": "rewind-ui/editing" })
        .children(
          h.div
            .class(styles.head)
            .children(
              h.div
                .class(styles.words)
                .children(
                  h.b.children("Editing an earlier message"),
                  h.p.children("Files changed since then stay as they are."),
                ),
              h.button
                .class(styles.button)
                .attrs({ type: "button", "data-testid": "rewind-ui/cancel" })
                .on("click", Message.CancelPressed())
                .children("Cancel"),
            ),
          ...jobs.map((job) =>
            h.div
              .key(job.id)
              .class(styles.job)
              .attrs({ "data-testid": "rewind-ui/job" })
              .children(
                h.span.class(styles.mark),
                h.b.children(job.title),
                h.span.class(styles.still).children("Still running"),
                h.button
                  .class(styles.button)
                  .attrs({
                    type: "button",
                    "aria-label": `Stop ${job.title}`,
                    "aria-disabled": stopping.includes(job.id) ? "true" : undefined,
                  })
                  .on("click", Message.StopPressed({ job: job.id }))
                  .children(stopping.includes(job.id) ? "Stopping" : "Stop"),
                problems[job.id] !== undefined &&
                  h.p.class(styles.problem).attr("role", "alert").children(problems[job.id]),
              ),
          ),
        );
    },
  });
};

const panelOver = (Bar: ReturnType<typeof barOver>) =>
  Html.component({
    name: "RewindEditing",
    props: EditingPanel.props,
    model: Schema.Struct({}),
    message: Schema.Never,
    events: PanelEvent,
    queries: { input: { query: EditedInput, args: ({ props }) => ({ session: props.session }) } },
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => {
      const input = Option.getOrElse(AsyncResult.value(h.queries.input), () => null);
      const root = h.div.class(styles.root);
      return input === null
        ? root
        : root.children(Bar(h, { key: "bar", props: { session: h.props.session, input } }));
    },
  });

export const editingPanel = Layer.unwrap(
  Effect.map(Daemon, (daemon) => EditingPanel.toLayer(panelOver(barOver(daemon)))),
).pipe(Layer.provide([editedInput, running, cancel]));
