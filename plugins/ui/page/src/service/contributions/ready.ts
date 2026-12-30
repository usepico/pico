import type * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Queue from "effect/Queue";
import type * as Query from "effect/ui/Query";
import type * as Scope from "effect/Scope";
import type { UiPlugin } from "@usepico/ui/client";
import type { OpenRequest } from "../layout.ts";
import { readyCommands } from "./commands.ts";
import { readyPickers } from "./pickers.ts";
import { readyPresets } from "./presets.ts";

// What a plugin offers to run from the window, each ready to run with the plugin's own services while its
// layer is held.
export const readyOf = (
  plugin: string,
  ui: UiPlugin.Defined,
  hold: Effect.Effect<boolean, never, Scope.Scope>,
  own: Context.Context<UiPlugin.Services | Query.Cache>,
  requests: Queue.Enqueue<OpenRequest>,
) => ({
  commands: readyCommands(plugin, ui, hold, own, requests),
  pickers: readyPickers(plugin, ui, hold, own),
  presets: readyPresets(plugin, ui, hold, own),
});
