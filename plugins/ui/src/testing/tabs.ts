import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { type ShownTabs, Tabs } from "@usepico/ui/client";

// The tabs of a window that shows those given, or none.
export const memoryTabs = (
  tabs: Stream.Stream<ShownTabs> = Stream.concat(
    Stream.succeed({ near: [], others: [], panel: [], sidebar: null }),
    Stream.never,
  ),
) => Layer.succeed(Tabs, Tabs.of({ all: tabs }));
