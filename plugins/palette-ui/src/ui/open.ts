import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { UiPlugin } from "@usepico/ui/client";
import { openId } from "../api.ts";

interface Listener {
  readonly queue: Queue.Queue<void>;
  // Whether the box was given a press that it has not come back from.
  processing: boolean;
}

const listening = new Set<Listener>();

// When a press had no box to take it, or the box that had it went before it showed it, for the next box.
let unshown: number | undefined;
const unshownFor = 1000;

export const opens = Stream.unwrap(
  Effect.gen(function* () {
    const listener: Listener = { queue: yield* Queue.unbounded<void>(), processing: false };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        listening.add(listener);
        if (unshown !== undefined && Date.now() - unshown < unshownFor)
          Queue.offerUnsafe(listener.queue, undefined);
        unshown = undefined;
      }),
      () =>
        Effect.sync(() => {
          listening.delete(listener);
          if (listener.processing || Queue.sizeUnsafe(listener.queue) > 0) unshown = Date.now();
        }),
    );
    return Stream.fromEffectRepeat(
      Effect.gen(function* () {
        listener.processing = false;
        const press = yield* Queue.take(listener.queue);
        listener.processing = true;
        return press;
      }),
    );
  }),
);

export const openPalette: UiPlugin.Command<typeof openId> = {
  id: openId,
  label: "Search",
  run: Effect.sync(() => {
    if (listening.size === 0) unshown = Date.now();
    for (const each of listening) Queue.offerUnsafe(each.queue, undefined);
    return null;
  }),
};
