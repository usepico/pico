import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { Layout } from "@usepico/ui/client";

// The tab a root shows, provided where the root mounts, so a Layout.open from its component knows
// which tab asked. Null outside a tab.
export const CallerTab = Context.Reference<string | null>("pico/ui-page/CallerTab", {
  defaultValue: () => null,
});

// A Layout.open call and the tab whose component made it, if one did.
export type OpenRequest = Parameters<typeof Layout.make>[0] & {
  readonly caller: string | null;
  readonly focus?: true;
  readonly asked?: number;
};

// Layout for plugin components: each Layout.open goes to requests, for the window's layout to carry
// out in order.
export const LayoutLive = (requests: Queue.Enqueue<OpenRequest>) =>
  Layout.toLayer((args) =>
    Effect.gen(function* () {
      yield* Queue.offer(requests, { ...args, caller: yield* CallerTab });
    }),
  );
