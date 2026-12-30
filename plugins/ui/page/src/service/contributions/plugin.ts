import type * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import type { UiHook, UiPlugin } from "@usepico/ui/client";
import type { OwnMark, OwnTitle } from "../../titles.ts";
import type { ReadyPreset } from "./presets.ts";

// What the window reads of a Feature a plugin lists in its tabs or sidebars. Feature.Any takes no
// Feature whose props are required.
export type OfferedFeature = Pick<Feature.Any, typeof Feature.TypeId | "props">;

export type Plugin =
  | {
      readonly _tag: "Loaded";
      readonly plugin: string;
      // Names the plugin's code, and stays while the code does.
      readonly id: string;
      readonly context: Context.Context<never>;
      readonly replaces: Context.Context<never>;
      readonly tabs: ReadonlyArray<OfferedFeature>;
      readonly openers: Stream.Stream<ReadonlyArray<UiPlugin.Opener>>;
      readonly sidebars: ReadonlyArray<OfferedFeature>;
      readonly titles: ReadonlyArray<OwnTitle>;
      readonly marks: ReadonlyArray<OwnMark>;
      readonly hooks: ReadonlyArray<UiHook.Handler>;
      readonly commands: ReadonlyArray<UiPlugin.Ready>;
      readonly presets: ReadonlyArray<ReadyPreset>;
      readonly bar: ReadonlyArray<OfferedFeature>;
      readonly stylesheet: string;
      // Keeps the plugin's layer open until the caller's scope closes; false once the plugin has
      // left the list, when its layer is closing.
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
    }
  // loading is "brief" while the code of a plugin that was just replaced loads, "slow" once that took
  // over half a second, and false once the plugin has failed for good. Only "slow" is worth telling.
  // reason is given for a plugin whose code the window tried to load and that failed for good, not for one
  // pico lists as off.
  | {
      readonly _tag: "Broken";
      readonly plugin: string;
      readonly problem: string;
      readonly reason?: string;
      readonly loading: false | "brief" | "slow";
    };

export const loadFailuresOf = (
  plugins: ReadonlyArray<Plugin>,
): ReadonlyArray<UiPlugin.LoadFailure> =>
  plugins.flatMap((plugin) =>
    plugin._tag === "Broken" && plugin.reason !== undefined
      ? [{ plugin: plugin.plugin, reason: plugin.reason }]
      : [],
  );
