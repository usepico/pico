import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { AutomationApi } from "@usepico/automation/api";
import { type EndState, type JobId, JobsApi } from "@usepico/jobs/api";
import { AutomationToolsApi } from "./api.ts";
import { callTimeout, longestWait, retryPace } from "./limits.ts";
import { type End, reportText } from "./model-text.ts";
import type { Start, Store } from "./store.ts";

export type Answer = typeof AutomationApi.actions.start.output.Type;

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

const retried = <A, R>(call: Effect.Effect<A, ActionFailed, R>) =>
  call.pipe(
    Effect.tapError((error) =>
      Effect.logWarning(
        "pico/automation-tools could not go on with an execution; it tries again",
        error,
      ),
    ),
    Effect.retry({ schedule: retryPace }),
    Effect.orDie,
  );

export const keeper = (store: Store) => {
  const interrupted = (id: JobId) =>
    retried(Actions.call(AutomationApi.actions.interrupt, { execution: id }, options));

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
  const keep = ({ id, session, automation, payload }: Start, answered: Deferred.Deferred<Answer>) =>
    Effect.gen(function* () {
      const answer = yield* retried(
        Actions.call(AutomationApi.actions.start, { id, automation, payload }, options),
      );
      if (answer._tag === "NoAutomation" || answer._tag === "InvalidPayload") {
        yield* store.remove(id);
        yield* Deferred.succeed(answered, answer);
        return;
      }
      yield* retried(
        Actions.call(
          JobsApi.actions.start,
          { id, session, title: automation, cancel: AutomationToolsApi.actions.cancel.name },
          options,
        ),
      );
      if (yield* store.isStopped(id)) yield* interrupted(id);
      yield* Deferred.succeed(answered, answer);
      const end = yield* ended(id);
      yield* retried(
        Actions.call(
          JobsApi.actions.finish,
          { id, state: stateOf(end), report: reportText(id, end) },
          options,
        ),
      );
      yield* store.remove(id);
    }).pipe(Effect.annotateLogs({ execution: id, session }));

  // The mark reaches a start that has not begun its execution yet, which has nothing to interrupt.
  const stop = (id: JobId) =>
    Effect.gen(function* () {
      if (!(yield* store.stop(id))) return false;
      yield* interrupted(id);
      return true;
    });

  return { keep, stop };
};
