import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";

export const drainable = () => {
  const base = new Scheduler.MixedScheduler();
  const dispatcher = base.makeDispatcher();
  const scheduler: Scheduler.Scheduler = {
    executionMode: "async",
    shouldYield: (fiber) => base.shouldYield(fiber),
    makeDispatcher: () => dispatcher,
  };
  // flush cannot reach the rest of a batch it is called from, so resume on an empty stack first.
  const drained = Effect.andThen(
    Effect.promise(() => Promise.resolve()),
    Effect.sync(() => dispatcher.flush()),
  );
  return { scheduler, drained };
};
