import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { ActionFailed, Plugin, PluginData, type SessionId } from "@pico/plugin-api";
import { Job, type JobId, type JobView } from "./api.ts";

interface JobDb {
  readonly path: string;
  readonly jobs: ReadonlyArray<JobView & { readonly session: SessionId }>;
}

const openJobDb = PluginData.dir.pipe(
  Effect.map((dir): JobDb => ({ path: `${dir}/job.db`, jobs: [] })),
);

const jobsOf = (db: JobDb, session: SessionId): Effect.Effect<ReadonlyArray<JobView>> =>
  Effect.succeed(db.jobs.filter((job) => job.session === session));

const cancelJob = (
  db: JobDb,
  session: SessionId,
  id: JobId,
): Effect.Effect<JobView, ActionFailed> => {
  const job = db.jobs.find((each) => each.session === session && each.id === id);
  return job === undefined
    ? Effect.fail(new ActionFailed({ message: `no job ${id} in this session` }))
    : Effect.succeed(job);
};

const waitForJobs = (
  db: JobDb,
  session: SessionId,
  seconds: number,
): Effect.Effect<ReadonlyArray<JobView>> =>
  Effect.sleep(Duration.seconds(seconds)).pipe(Effect.andThen(jobsOf(db, session)));

export default Plugin.define(Job, {
  setup: () =>
    Effect.gen(function* () {
      const db = yield* openJobDb;
      return {
        list: {
          run: (_input, call) => jobsOf(db, call.session),
          render: (jobs) => jobs.map((j) => `${j.id} ${j.state} ${j.title}`).join("\n"),
        },
        cancel: { run: ({ id }, call) => cancelJob(db, call.session, id) },
        wait: {
          run: ({ seconds }, call) => waitForJobs(db, call.session, seconds ?? 600),
          timeout: ({ seconds }) => Duration.seconds((seconds ?? 600) + 30),
        },
        report: {
          run: () =>
            Effect.succeed({ reported: db.jobs.filter((j) => j.state === "ended").length }),
        },
      };
    }),
});
