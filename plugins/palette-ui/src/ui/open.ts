import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { UiPlugin } from "@usepico/ui/client";
import { openId } from "../api.ts";

const listening = new Set<() => void>();

export const opens = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const open = () => void Queue.offerUnsafe(queue, undefined);
      listening.add(open);
      return open;
    }),
    (open) => Effect.sync(() => void listening.delete(open)),
  ),
);

export const openPalette: UiPlugin.Command<typeof openId> = {
  id: openId,
  label: "Search",
  run: Effect.sync(() => {
    for (const open of listening) open();
    return null;
  }),
};
