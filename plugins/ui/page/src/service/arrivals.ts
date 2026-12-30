import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

// The places inside tabs that open requests named, until the tab's component takes them. A place for a tab
// whose component is not reading yet waits for it, the newest alone, and goes once read. pending is told,
// from the moment a place is given, while a tab has a place its component has not finished with, as that
// component's fiber runs after whatever the window does next, such as showing the tab.
export const makeArrivals = (pending: (tab: string, on: boolean) => void = () => {}) => {
  const waiting = new Map<string, { readonly at: unknown }>();
  const reading = new Map<string, (at: unknown) => void>();
  const unhandled = new Map<string, number>();
  const count = (tab: string, change: number) => {
    const now = Math.max(0, (unhandled.get(tab) ?? 0) + change);
    if (now === 0) unhandled.delete(tab);
    else unhandled.set(tab, now);
    pending(tab, now > 0);
  };
  return {
    give: (tab: string, at: unknown) => {
      const read = reading.get(tab);
      if (read !== undefined) {
        count(tab, 1);
        read(at);
      } else {
        if (!waiting.has(tab)) count(tab, 1);
        waiting.set(tab, { at });
      }
    },
    drop: (tab: string) => {
      if (waiting.delete(tab)) count(tab, -1);
    },
    of: (tab: string): Stream.Stream<unknown> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<unknown>();
          const read = (at: unknown) => void Queue.offerUnsafe(queue, at);
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              reading.set(tab, read);
              const held = waiting.get(tab);
              waiting.delete(tab);
              if (held !== undefined) read(held.at);
            }),
            () =>
              Effect.sync(() => {
                if (reading.get(tab) === read) reading.delete(tab);
                count(tab, -(unhandled.get(tab) ?? 0));
              }),
          );
          // A place is done with when its component asks for the next, as it does after it handled it.
          let taken = false;
          return Stream.fromEffectRepeat(
            Effect.suspend(() => {
              if (taken) count(tab, -1);
              taken = false;
              return Queue.take(queue).pipe(
                Effect.tap(() => Effect.sync(() => void (taken = true))),
              );
            }),
          );
        }),
      ),
  };
};
