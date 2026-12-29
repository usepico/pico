import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

// The places inside tabs that open requests named, until the tab's component takes them. A place for a tab
// whose component is not reading yet waits for it, the newest alone, and goes once read.
export const makeArrivals = () => {
  const waiting = new Map<string, { readonly at: unknown }>();
  const reading = new Map<string, (at: unknown) => void>();
  return {
    give: (tab: string, at: unknown) => {
      const read = reading.get(tab);
      if (read === undefined) waiting.set(tab, { at });
      else read(at);
    },
    drop: (tab: string) => {
      waiting.delete(tab);
    },
    of: (tab: string): Stream.Stream<unknown> =>
      Stream.callback<unknown>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const read = (at: unknown) => Queue.offerUnsafe(queue, at);
            reading.set(tab, read);
            const held = waiting.get(tab);
            waiting.delete(tab);
            if (held !== undefined) read(held.at);
            return read;
          }),
          (read) =>
            Effect.sync(() => {
              if (reading.get(tab) === read) reading.delete(tab);
            }),
        ),
      ),
  };
};
