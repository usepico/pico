import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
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
