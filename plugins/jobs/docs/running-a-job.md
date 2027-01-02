# Running a job from a plugin

A plugin that runs work in the background for a session records it as a job, so that the model can list, wait for and cancel it, and the session gets the report. The plugin owns the job and ends it.

```ts
Effect.gen(function* () {
  const { last } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
  const start = last ?? Seq.make(0); // first thing, before the work or anything that waits; keep it where a restart finds it
  const started = yield* Actions.call(JobsApi.actions.start, {
    id, // a ULID you choose
    session,
    title: "bun test",
    start, // the seq of the session's newest entry, read when the work was asked for
    cancel: "acme/worker/stop", // an action of your own plugin
  });
  if (started._tag === "NoSession") return; // the session is gone: do not run the work

  if (started._tag === "Duplicate" && started.job.state !== "running") return; // it ended already: do not run the work again

  // ... the work, then end it. The report reaches the model once, as a notice.
  yield* Actions.call(JobsApi.actions.finish, { id, state: "done", report: "412 tests passed" });
});
```

- `start` is the seq of the session's newest entry when the work began. Read it first thing, before anything that can wait, and keep it where a restart finds it, such as the row or file that records the work. Pass the same value each time you start the same `id`: the job is recorded later than the work began, and a retry is later still. `pico/jobs` lists it as the job's `start` and passes it to `pico/loop/notify` with the report, so a rewind to a message the user sent after the work began keeps the report. A `start` read after that message drops the report with the rewind. A `start` beyond the session's newest entry fails the call and records no job.
- The cancel action gets `{ job }`, stops the work, and calls `finish` with the state `cancelled`. It runs when the model cancels the job and when the session is archived.
- Start the same `id` again after a restart. It answers `Duplicate` with the job and records nothing. Run the work again only when the job is still `running`, as the example does.
- Only the plugin that started a job ends it with `finish`, also after pico restarted. `pico/jobs` ends a job itself only as cancelled, when the cancel action fails.
- `start` answers `NoSession` and `finish` answers `NotFound` when the session or the job is gone, as after a delete. Stop the work and forget the job. Do not try again.
