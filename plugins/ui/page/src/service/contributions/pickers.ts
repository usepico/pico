import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Query from "effect/ui/Query";
import type * as Scope from "effect/Scope";
import { NewTab, type NewTabRequest, type UiPlugin } from "@usepico/ui/client";
import type { Plugin } from "../plugins.ts";
import { idIn } from "./loaded.ts";

// A picker as the window runs it: with the plugin's own services, while the plugin's layer is held. It does
// nothing once the plugin has left, and a defect of the picker is logged under the plugin's name.
export interface ReadyPicker {
  readonly plugin: string;
  readonly id: string;
  readonly open: (request: NewTabRequest) => Effect.Effect<void>;
}

export const readyPickers = (
  plugin: string,
  ui: UiPlugin.Defined,
  hold: Effect.Effect<boolean, never, Scope.Scope>,
  own: Context.Context<UiPlugin.Services | Query.Cache>,
): ReadonlyArray<ReadyPicker> =>
  ui.pickers.map(({ id, open }) => ({
    plugin,
    id,
    open: (request) =>
      Effect.scoped(Effect.flatMap(hold, (held) => (held ? open(request) : Effect.void))).pipe(
        Effect.provideContext(own),
        Effect.tapDefect((defect) => Effect.logWarning(`${plugin} could not open "${id}"`, defect)),
        Effect.catchDefect(() => Effect.void),
      ),
  }));

// The id of the picker the NewTab hook names over this list of plugins alone.
export const newTabIn = (plugins: ReadonlyArray<Plugin>) => idIn(NewTab, plugins);

export const pickerOf = (plugins: ReadonlyArray<Plugin>, id: string | null) =>
  id === null
    ? undefined
    : plugins
        .flatMap((plugin) => (plugin._tag === "Loaded" ? plugin.pickers : []))
        .find((each) => each.id === id);
