import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ActionFailed, type PluginId } from "@pico/plugin-api";
import type { Definition } from "./definition.ts";
import { type Found, placeOf, type Source } from "./found-plugin.ts";
import type { Planned } from "./plan.ts";

export type KnownPlugin =
  | { readonly _tag: "Host" }
  | {
      readonly _tag: "Loaded";
      readonly definition: Definition;
      readonly started: Option.Option<unknown>;
    }
  | { readonly _tag: "Unloaded"; readonly source: Source };

export type KnownPlugins = ReadonlyMap<PluginId, KnownPlugin>;

export const knownPlugins = (
  hosted: ReadonlyArray<PluginId>,
  found: ReadonlyArray<Found>,
  planned: ReadonlyArray<Planned>,
): KnownPlugins => {
  const started = new Map(
    planned.flatMap((plan) =>
      plan._tag === "Start" ? [[plan.definition.api.id, plan.settings] as const] : [],
    ),
  );
  const known = new Map<PluginId, KnownPlugin>(hosted.map((id) => [id, { _tag: "Host" }]));
  for (const plugin of found) {
    if (plugin._tag === "Loaded") {
      const id = plugin.definition.api.id;
      known.set(id, {
        _tag: "Loaded",
        definition: plugin.definition,
        started: started.has(id) ? Option.some(started.get(id)) : Option.none(),
      });
    } else if (plugin.id !== undefined && !known.has(plugin.id))
      known.set(plugin.id, { _tag: "Unloaded", source: plugin.source });
  }
  return known;
};

export const known = (plugins: KnownPlugins, id: PluginId) => {
  const plugin = plugins.get(id);
  return plugin === undefined
    ? Effect.fail(ActionFailed.failed(`no plugin the host found has the id ${id}`))
    : Effect.succeed(plugin);
};

export const writable = (plugins: KnownPlugins, id: PluginId) =>
  Effect.flatMap(known(plugins, id), (plugin) =>
    plugin._tag === "Host"
      ? Effect.fail(
          ActionFailed.failed(`${id} is part of the host: it is always on and takes no settings`),
        )
      : Effect.succeed(plugin),
  );

export const checkable = (
  plugins: KnownPlugins,
  id: PluginId,
): Effect.Effect<Definition, ActionFailed> =>
  Effect.flatMap(writable(plugins, id), (plugin) =>
    plugin._tag === "Loaded"
      ? Effect.succeed(plugin.definition)
      : Effect.fail(
          ActionFailed.failed(
            `the host cannot check the settings of ${id}: it did not load from ${placeOf(plugin.source)}`,
          ),
        ),
  );
