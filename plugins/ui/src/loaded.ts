import * as Context from "effect/Context";
import type * as Stream from "effect/Stream";
import type { Stage } from "@usepico/kernel-api";
import type { Ready } from "./command/command.ts";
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

export class Loaded extends Context.Service<
  Loaded,
  { readonly changes: Stream.Stream<Contributions> }
>()("pico/ui/Loaded") {}
