import type * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import type * as Scope from "effect/Scope";
import { FirstOpen, type ShownTab, type UiPlugin } from "@usepico/ui/client";
import { offeredTabs } from "../../menu.ts";
import type { Tab } from "../../tab.ts";
import type { Plugin } from "../plugins.ts";
import { loadedFrom } from "./loaded.ts";

export class PresetFailed extends Data.TaggedError("pico/ui-page/PresetFailed")<{
  readonly label: string;
}> {}

// A preset as the window runs it: what its sidebar shows, or null, and tabs, which runs the plugin's
// effect once with the plugin's own services, in the caller's scope. It holds the plugin's layer until it
// ends, and is interrupted when the plugin had left before it started. A defect of the effect is logged
// under the plugin's name and fails with PresetFailed.
export interface ReadyPreset {
  readonly plugin: string;
  readonly id: string;
  readonly label: string;
  readonly note: string | undefined;
  readonly sidebar: Tab | null;
  readonly panels: UiPlugin.PanelTree;
  readonly tabs: Effect.Effect<
    Readonly<Record<string, ReadonlyArray<ShownTab> | undefined>>,
    PresetFailed,
    Scope.Scope
  >;
}

export const readyPresets = (
  plugin: string,
  ui: UiPlugin.Defined,
  hold: Effect.Effect<boolean, never, Scope.Scope>,
  own: Context.Context<UiPlugin.Services | Query.Cache>,
): ReadonlyArray<ReadyPreset> =>
  ui.presets.map(({ id, label, note, sidebar, panels, tabs }) => ({
    plugin,
    id,
    label,
    note,
    sidebar: sidebar === undefined ? null : (offeredTabs([sidebar])[0] ?? null),
    panels,
    tabs: Effect.flatMap(hold, (held) =>
      held ? (tabs ?? Effect.succeed({})) : Effect.interrupt,
    ).pipe(
      Effect.provideContext(own),
      Effect.tapDefect((defect) =>
        Effect.logWarning(`${plugin} could not lay out "${label}"`, defect),
      ),
      Effect.catchDefect(() => Effect.fail(new PresetFailed({ label }))),
    ),
  }));

export const presetsOf = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<ReadyPreset> =>
  plugins.flatMap((plugin) => (plugin._tag === "Loaded" ? plugin.presets : []));

// Whether a plugin of the list has not finished loading, so that a later list may hold more presets.
export const stillLoading = (plugins: ReadonlyArray<Plugin>) =>
  plugins.some((plugin) => plugin._tag === "Broken" && plugin.loading !== false);

// The value of the pico/ui/first-open hook over this list of plugins alone.
export const firstOpenIn = (plugins: ReadonlyArray<Plugin>) =>
  Effect.flatMap(FirstOpen.runner, (run) => Stream.runHead(run(Stream.succeed(null)))).pipe(
    Effect.map(Option.getOrNull),
    Effect.provideContext(loadedFrom(Stream.succeed(plugins), Stream.succeed([]))),
  );
