import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { UiPlugin } from "@usepico/ui/client";

const listening = new Set<() => void>();

export const shows = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const show = () => void Queue.offerUnsafe(queue, undefined);
      listening.add(show);
      return show;
    }),
    (show) => Effect.sync(() => void listening.delete(show)),
  ),
);

export const showKeys: UiPlugin.Command<"pico/keys-ui/show"> = {
  id: "pico/keys-ui/show",
  label: "Keyboard shortcuts",
  run: Effect.sync(() => {
    for (const show of listening) show();
    return null;
  }),
};
