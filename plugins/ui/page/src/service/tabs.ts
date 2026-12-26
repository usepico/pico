import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { type ShownTabs, Tabs } from "@usepico/ui/client";

// What a shell tells its tabs through, once the tabs of the last window are back and after each change.
export const shownTabs = PubSub.sliding<ShownTabs>({ capacity: 1, replay: 1 });

// PubSub.publishUnsafe would drop the newest value, not the oldest, while a reader is busy.
export const tellTabs = (shown: PubSub.PubSub<ShownTabs>, tabs: ShownTabs) =>
  Effect.runSync(PubSub.publish(shown, tabs));

export const TabsLive = (shown: PubSub.PubSub<ShownTabs>) =>
  Layer.succeed(Tabs, Tabs.of({ all: Stream.fromPubSub(shown) }));
