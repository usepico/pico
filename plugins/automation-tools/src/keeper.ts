import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { AutomationApi } from "@usepico/automation/api";
import { type EndState, type JobId, JobsApi } from "@usepico/jobs/api";
import { AutomationToolsApi } from "./api.ts";
import { callTimeout, longestWait, retryPace } from "./limits.ts";
import { type End, reportText } from "./model-text.ts";
import type { Start, Store } from "./store.ts";

const options = { timeout: callTimeout };

const stateOf = (end: End): EndState => {
  if (end._tag === "NotFound") return "failed";
  switch (end.status) {
    case "succeeded":
      return "done";
    case "failed":
      return "failed";
    case "interrupted":
      return "cancelled";
  }
};

const retried = <A, E, R>(step: Effect.Effect<A, E, R>) =>
  step.pipe(
    Effect.tapError((error) =>
      Effect.logWarning(
        "pico/automation-tools could not go on with an execution; it tries again",
        error,
      ),
    ),
    Effect.retry({ schedule: retryPace }),
    Effect.orDie,
  );

const interrupt = (id: JobId) =>
  Actions.call(AutomationApi.actions.interrupt, { execution: id }, options);

// A stop marked while the start was on its way found no execution to interrupt yet.
const begin = (store: Store, { id, automation, payload }: Start) =>
  Effect.gen(function* () {
    if (yield* store.isStopped(id)) return yield* interrupt(id);
    const answer = yield* Actions.call(
      AutomationApi.actions.start,
      { id, automation, payload },
      options,
    );
    return (yield* store.isStopped(id)) ? yield* interrupt(id) : answer;
  });

export type Answer = Effect.Success<ReturnType<typeof begin>> | { readonly _tag: "NoSession" };

const isRunning = ({ id, session }: Start) =>
  Effect.map(Actions.call(JobsApi.actions.list, { session }, options), ({ jobs }) =>
    jobs.some((job) => job.id === id && job.state === "running"),
  );

export const keeper = (store: Store) => {
  const ended = (id: JobId) =>
    Effect.gen(function* () {
      while (true) {
        const answer = yield* retried(
          Actions.call(AutomationApi.actions.wait, { execution: id, timeout: longestWait }),
        );
        if (answer._tag !== "TimedOut") return answer;
      }
    });

  // Each call is safe to repeat, so a start that pico's end cut short runs again from the top.
  const keep = (start: Start, answered: Deferred.Deferred<Answer>) => {
    const { id, session, automation } = start;
    return Effect.gen(function* () {
      const answer = yield* retried(begin(store, start));
      // Stopped before its execution began, or its execution was deleted after its job was cancelled.
      if (answer._tag === "NotFound" && !(yield* retried(isRunning(start)))) {
        yield* retried(store.remove(id));
        yield* Deferred.succeed(answered, { _tag: "NoSession" });
        return;
      }
      if (answer._tag === "NoAutomation" || answer._tag === "InvalidPayload") {
        yield* retried(store.remove(id));
        yield* Deferred.succeed(answered, answer);
        return;
      }
      const recorded = yield* retried(
        Actions.call(
          JobsApi.actions.start,
          {
            id,
            session,
            title: automation,
            start: start.start,
            cancel: AutomationToolsApi.actions.cancel.name,
          },
          options,
        ),
      );
      if (recorded._tag === "NoSession") {
        yield* retried(interrupt(id));
        yield* retried(store.remove(id));
        yield* Deferred.succeed(answered, recorded);
        return;
      }
      // While this plugin was off, pico/jobs ended a cancelled job without it.
      if (recorded._tag === "Duplicate" && recorded.job.state !== "running")
        yield* retried(interrupt(id));
      yield* Deferred.succeed(answered, answer);
      const end = yield* ended(id);
      yield* retried(
        Actions.call(
          JobsApi.actions.finish,
          { id, state: stateOf(end), report: reportText(id, end) },
          options,
        ),
      );
      yield* retried(store.remove(id));
    }).pipe(Effect.annotateLogs({ execution: id, session }));
  };

  const stop = (id: JobId) =>
    Effect.gen(function* () {
      if (!(yield* retried(store.stop(id)))) return false;
      yield* retried(interrupt(id));
      return true;
    });

  // Fails, instead of trying again, so that the delete of the session stops and can be asked again.
  // A start whose execution has not begun keeps its stopped row: its keeper ends it when it gets there.
  const forget = (session: SessionId) =>
    Effect.gen(function* () {
      yield* Effect.forEach(
        yield* store.stopSession(session),
        (id) =>
          Effect.gen(function* () {
            const answer = yield* interrupt(id);
            if (answer._tag !== "NotFound") yield* store.remove(id);
          }).pipe(Effect.orDie),
        { concurrency: "unbounded", discard: true },
      );
    });

  return { keep, stop, forget };
};
