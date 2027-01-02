// A plugin that runs jobs through pico/jobs on request: begin starts one, end finishes it, and stop,
// the cancel action it names unless begin names another, finishes it as cancelled, or fails for a
// job begun as stubborn. begin reads the session's newest seq as the job's start unless it is given one.
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Action, ActionFailed, ActionName, Actions, Plugin, PluginName } from "@usepico/kernel-api";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { EndState, JobId, JobsApi } from "../../../../src/api.ts";

export const WorkerApi = Plugin.api("acme/worker", {
  actions: {
    begin: Action.define({
      description: "Start a job through pico/jobs.",
      input: Schema.Struct({
        id: JobId,
        session: SessionId,
        title: Schema.String,
        start: Schema.optionalKey(Seq),
        stubborn: Schema.optionalKey(Schema.Boolean),
        cancel: Schema.optionalKey(ActionName),
      }),
      output: JobsApi.actions.start.output,
    }),
    end: Action.define({
      description: "Finish a job through pico/jobs.",
      input: Schema.Struct({ id: JobId, state: EndState, report: Schema.String }),
      output: JobsApi.actions.finish.output,
    }),
    stop: Action.define({
      description: "Stop a job: finish it as cancelled, or fail when it was begun as stubborn.",
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
    stops: Action.define({
      description: "List each stop call, oldest first, with the plugin that made it.",
      output: Schema.Array(Schema.Struct({ job: JobId, by: PluginName })),
    }),
  },
});

export default Plugin.define(WorkerApi, {
  requires: [JobsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const stubborn = yield* Ref.make<ReadonlySet<JobId>>(new Set());
      const stops = yield* Ref.make<ReadonlyArray<{ job: JobId; by: PluginName }>>([]);
      return {
        begin: {
          run: ({
            id,
            session,
            title,
            start,
            stubborn: refuses = false,
            cancel = WorkerApi.actions.stop.name,
          }) =>
            Effect.gen(function* () {
              const place =
                start ??
                (yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 })).last ??
                Seq.make(0);
              yield* Ref.update(stubborn, (ids) => (refuses ? new Set([...ids, id]) : ids));
              return yield* Actions.call(JobsApi.actions.start, {
                id,
                session,
                title,
                start: place,
                cancel,
              });
            }),
        },
        end: { run: (finish) => Actions.call(JobsApi.actions.finish, finish) },
        stop: {
          run: ({ job }, call) =>
            Effect.gen(function* () {
              yield* Ref.update(stops, (all) => [...all, { job, by: call.by }]);
              if ((yield* Ref.get(stubborn)).has(job))
                return yield* ActionFailed.failed(`acme/worker cannot stop job ${job}`);
              yield* Actions.call(JobsApi.actions.finish, {
                id: job,
                state: "cancelled",
                report: "stopped on request",
              });
              return null;
            }),
        },
        stops: { run: () => Ref.get(stops) },
      };
    }),
});
