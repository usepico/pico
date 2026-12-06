import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActionFailed, Invalid, Plugin, type PluginId } from "@pico/plugin-api";
import { Config } from "./api/config.ts";
import type { Boot } from "./boot-report.ts";
import type { ConfigFile } from "./config-file.ts";
import { checkable, type KnownPlugin, type KnownPlugins, known } from "./known-plugin.ts";
import { isTable, type PicoToml } from "./api/pico-toml.ts";
import { accepted, settingsIn, tableOf } from "./plugin-table.ts";
import { revisionOf } from "./revision.ts";
import { canonical, jsonOf, restored } from "./toml-value.ts";

export interface Hosted {
  readonly file: ConfigFile;
  readonly boot: PicoToml;
  readonly plugins: KnownPlugins;
}

const startedWith = (
  booted: Deferred.Deferred<Boot>,
  id: PluginId,
  plugin: KnownPlugin,
): Effect.Effect<Option.Option<unknown>> => {
  if (plugin._tag === "Host") return Effect.succeedSome({});
  if (plugin._tag === "Unloaded") return Effect.succeedNone;
  const schema = plugin.definition.settings;
  return Effect.flatMap(Deferred.await(booted), ({ settings }) =>
    !settings.has(id)
      ? Effect.succeedNone
      : schema === undefined
        ? Effect.succeedSome({})
        : Effect.asSome(Effect.orDie(Schema.encodeUnknownEffect(schema)(settings.get(id)))),
  );
};

export const configPlugin = ({ file, boot, plugins }: Hosted, booted: Deferred.Deferred<Boot>) =>
  Plugin.define(Config, {
    setup: () =>
      Effect.succeed({
        get: {
          run: ({ plugin: id }) =>
            Effect.gen(function* () {
              const plugin = yield* known(plugins, id);
              const table = (yield* file.read).toml.plugins.get(id);
              const settings = yield* startedWith(booted, id, plugin);
              return {
                table: jsonOf(table ?? {}),
                revision: revisionOf(table),
                ...Option.match(settings, {
                  onNone: () => ({}),
                  onSome: (started) => ({ settings: jsonOf(started) }),
                }),
                restartPending: canonical(table ?? {}) !== canonical(boot.plugins.get(id) ?? {}),
              };
            }),
        },
        set: {
          run: ({ plugin: id, settings, revision }) =>
            Effect.gen(function* () {
              const definition = yield* checkable(plugins, id);
              if (Object.hasOwn(settings, "enabled"))
                return yield* new ActionFailed({
                  reason: new Invalid({
                    message: `${id}: enabled is not a setting; plugins_enable and plugins_disable turn a plugin on and off`,
                  }),
                });
              return yield* file.writeTable(id, (current) =>
                Effect.gen(function* () {
                  if (revisionOf(current) !== revision) return { _tag: "Stale" } as const;
                  if (current !== undefined && !isTable(current))
                    return yield* ActionFailed.failed(
                      `${id}: pico.toml sets it to ${Formatter.format(current)}, which is not a table of settings; plugins_enable and plugins_disable write a table in its place, or edit the file by hand`,
                    );
                  const table = tableOf(current);
                  const kept = tableOf(restored(settingsIn(table), settings));
                  yield* accepted(id, definition, kept);
                  return {
                    _tag: "Write",
                    table: "enabled" in table ? { ...kept, enabled: table.enabled } : kept,
                  } as const;
                }),
              );
            }),
        },
      }),
  });
