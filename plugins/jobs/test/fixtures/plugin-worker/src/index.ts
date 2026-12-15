// A plugin that runs jobs through pico/jobs on request: begin starts one, end finishes it, and stop,
// the cancel action it names unless begin names another, finishes it as cancelled, or fails for a
// job begun as stubborn.
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Action, ActionFailed, ActionName, Actions, Plugin, PluginName } from "@pico/kernel-api";
import { SessionId } from "@pico/plugin-transcript/api";
import { EndState, JobId, JobsApi } from "../../../../src/api.ts";

export const WorkerApi = Plugin.api("acme/worker", {
  actions: {
    begin: Action.command({
      description: "Start a job through pico/jobs.",
      input: Schema.Struct({
        id: JobId,
        session: SessionId,
        title: Schema.String,
        stubborn: Schema.optionalKey(Schema.Boolean),
        cancel: Schema.optionalKey(ActionName),
      }),
      output: JobsApi.actions.start.output,
    }),
    end: Action.command({
      description: "Finish a job through pico/jobs.",
      input: Schema.Struct({ id: JobId, state: EndState, report: Schema.String }),
      output: JobsApi.actions.finish.output,
    }),
    stop: Action.command({
      description: "Stop a job: finish it as cancelled, or fail when it was begun as stubborn.",
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
    stops: Action.query({
      description: "List each stop call, oldest first, with the plugin that made it.",
      output: Schema.Array(Schema.Struct({ job: JobId, by: PluginName })),
    }),
  },
});

export default Plugin.define(WorkerApi, {
  requires: [JobsApi],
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
            stubborn: refuses = false,
            cancel = WorkerApi.actions.stop.name,
          }) =>
            Effect.andThen(
              Ref.update(stubborn, (ids) => (refuses ? new Set([...ids, id]) : ids)),
              Actions.call(JobsApi.actions.start, {
                id,
                session,
                title,
                cancel,
              }),
            ),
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
