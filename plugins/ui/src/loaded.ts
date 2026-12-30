import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Stage } from "@usepico/kernel-api";
import type { Ready } from "./command/command.ts";
import type { PanelId } from "./tabs/panel.ts";
import type { ShownTab } from "./tabs/tabs.ts";

export interface Placed {
  readonly plugin: string;
  readonly hook: string;
  readonly stage: Stage;
  readonly run: (value: unknown) => unknown;
}

export interface Contributions {
  readonly handlers: ReadonlyArray<Placed>;
  readonly commands: ReadonlyArray<Ready>;
  // The Features the window's sidebars can show, each with its title.
  readonly sidebars: ReadonlyArray<{ readonly feature: string; readonly title: string }>;
  // The Features the window's + menu offers as tabs, each with the props it opens with and its title.
  readonly tabs: ReadonlyArray<ShownTab & { readonly title: string }>;
}

// An opener of the + menu, run for a Panel as choosing it in that Panel's menu does: it makes the tab and
// opens it there. It ends once the tab is open, and carries on to open it when its caller is interrupted.
export interface ReadyOpener {
  readonly plugin: string;
  readonly label: string;
  readonly run: (panel: PanelId) => Effect.Effect<void>;
}

// openers are those of all plugins, now and after each change, empty where the shell has no + menu to
// run them from. They are apart from changes, whose every value runs each hook again.
export class Loaded extends Context.Service<
  Loaded,
  {
    readonly changes: Stream.Stream<Contributions>;
    readonly openers: Stream.Stream<ReadonlyArray<ReadyOpener>>;
  }
>()("pico/ui/Loaded") {}

// A plugin whose front-end code the window tried to load and that failed for good, with why, in a
// sentence that follows "Its UI did not load: ".
export interface LoadFailure {
  readonly plugin: string;
  readonly reason: string;
}

// The plugins that failed to load in this window, now and after each change. A plugin still loading, and
// one that pico lists as off, are not among them; one tried again after a reconnect keeps its last failure for up to half
// a second. Empty where the shell runs no plugin code.
export const LoadFailures = Context.Reference<Stream.Stream<ReadonlyArray<LoadFailure>>>(
  "pico/ui/LoadFailures",
  { defaultValue: () => Stream.succeed([]) },
);
