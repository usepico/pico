import * as Context from "effect/Context";
import type * as Stream from "effect/Stream";

// A Feature by its name, with its props encoded, as Layout.open takes them.
export interface ShownTab {
  readonly feature: string;
  readonly props: unknown;
}

// near holds the tabs a Layout.open chooses from, those of the current Space in the desktop window. The
// one reuse would replace comes before the others of its Feature.
export interface ShownTabs {
  readonly near: ReadonlyArray<ShownTab>;
  readonly others: ReadonlyArray<ShownTab>;
}

// Every tab the window has, now and after each change. The first value comes once the tabs of the last
// window are back. A tab that moves is in each value.
export class Tabs extends Context.Service<Tabs, { readonly all: Stream.Stream<ShownTabs> }>()(
  "pico/ui/Tabs",
) {}
