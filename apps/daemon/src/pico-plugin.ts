import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Config, Plugins } from "@pico/host/api";
import { Action, ActionFailed, Actions, Plugin, type PluginId } from "@pico/plugin-api";
import { Daemon } from "./daemon-plugin.ts";

const plugin = Config.actions.get.input.fields.plugin.annotate({
  description: "The plugin's id, <scope>/<name>, as pico_plugins-list shows it.",
});

const settings = Config.actions.set.input.fields.settings.annotate({
  description:
    "The plugin's whole settings table, which replaces the one in pico.toml. Only the plugin's settings; pico_plugins-enable and pico_plugins-disable turn it on and off.",
});

const revision = Config.actions.set.input.fields.revision;

const Written = Schema.Struct({ plugin: Config.actions.get.input.fields.plugin, revision });
type Written = typeof Written.Type;

const Switch = Schema.Struct({ plugin });

export const Pico = Plugin.api("pico/pico", {
  actions: {
    "config-get": Action.query({
      description:
        "Read one plugin's table in pico.toml, pico's config file: the table as the file holds it now, its revision, the settings the plugin runs with, and whether the table changed since pico started. Pass the revision to pico_config-set.",
      input: Switch,
      output: Config.actions.get.output,
    }),
    "config-set": Action.command({
      description:
        "Replace one plugin's settings in pico.toml, keeping the file's comments. Pass the revision from pico_config-get; when the table changed after that read, nothing is written. The new settings take effect after pico_restart.",
      input: Schema.Struct({
        plugin,
        settings,
        revision: revision.annotate({
          description: "The revision pico_config-get returned for this plugin's table.",
        }),
      }),
      output: Written,
    }),
    "plugins-list": Action.query({
      description:
        "List every plugin pico found, whether each is on and why it is off, the warnings pico gave when it started, and whether pico.toml changed since then.",
      output: Plugins.actions.list.output,
    }),
    "plugins-enable": Action.command({
      description:
        "Turn a plugin on in pico.toml. It starts after pico_restart. Its settings in pico.toml must be valid first.",
      input: Switch,
      output: Written,
    }),
    "plugins-disable": Action.command({
      description:
        "Turn a plugin off in pico.toml. It stops after pico_restart, together with every plugin that requires it.",
      input: Switch,
      output: Written,
    }),
    restart: Action.command({
      description:
        "Restart pico so that the changes in pico.toml take effect. pico checks pico.toml first and refuses to restart when the file is invalid. The restart stops pico's background processes; this run continues in the new pico.",
      output: Daemon.actions.restart.output,
    }),
  },
});

type WriteResult = typeof Config.actions.set.output.Type;

const ownTable = ActionFailed.failed(
  `nothing was written to pico.toml: ${Pico.id} gives you these actions, so only the user changes its table; ask the user to make this change`,
);

const othersOnly = (plugin: PluginId) => (plugin === Pico.id ? Effect.fail(ownTable) : Effect.void);

const settingsOnly = (plugin: PluginId, settings: Readonly<Record<string, unknown>>) =>
  Object.hasOwn(settings, "enabled")
    ? Effect.fail(
        ActionFailed.failed(
          `nothing was written to pico.toml: enabled is not a setting; turn ${plugin} on or off with ${Pico.actions["plugins-enable"].name} or ${Pico.actions["plugins-disable"].name}`,
        ),
      )
    : Effect.void;

const written =
  (plugin: PluginId, conflict: (revision: string) => string) => (result: WriteResult) =>
    result._tag === "Written"
      ? Effect.succeed({ plugin, revision: result.revision })
      : Effect.fail(ActionFailed.failed(conflict(result.revision)));

const changedWhileWriting = (action: string, plugin: PluginId) => (now: string) =>
  `nothing was written to pico.toml: the file changed while this call wrote it, and ${plugin}'s table is now at revision ${now}; call ${action} again`;

const takesEffect = (change: string, when: string) => (output: Written) =>
  `pico.toml now ${change} ${output.plugin}. ${when} after pico_restart. The table's revision is now ${output.revision}.`;

export const picoPlugin = Plugin.define(Pico, {
  defaultEnabled: false,
  requires: [Config, Plugins, Daemon],
  setup: () =>
    Effect.succeed({
      "config-get": { run: (input) => Actions.call(Config.actions.get, input) },
      "config-set": {
        run: (input) =>
          othersOnly(input.plugin).pipe(
            Effect.andThen(settingsOnly(input.plugin, input.settings)),
            Effect.andThen(Actions.call(Config.actions.set, input)),
            Effect.flatMap(
              written(input.plugin, (now) =>
                now === input.revision
                  ? changedWhileWriting(Pico.actions["config-set"].name, input.plugin)(now)
                  : `nothing was written to pico.toml: ${input.plugin}'s table changed since you read it (its revision is now ${now}, not ${input.revision}); read it again with pico_config-get, then retry`,
              ),
            ),
          ),
        render: takesEffect("holds the new settings of", "They take effect"),
      },
      "plugins-list": { run: () => Actions.call(Plugins.actions.list, {}) },
      "plugins-enable": {
        run: ({ plugin }) =>
          othersOnly(plugin).pipe(
            Effect.andThen(Actions.call(Plugins.actions.enable, { plugin })),
            Effect.flatMap(
              written(plugin, changedWhileWriting(Pico.actions["plugins-enable"].name, plugin)),
            ),
          ),
        render: takesEffect("turns on", "It starts"),
      },
      "plugins-disable": {
        run: ({ plugin }) =>
          othersOnly(plugin).pipe(
            Effect.andThen(Actions.call(Plugins.actions.disable, { plugin })),
            Effect.flatMap(
              written(plugin, changedWhileWriting(Pico.actions["plugins-disable"].name, plugin)),
            ),
          ),
        render: takesEffect("turns off", "It stops"),
      },
      restart: {
        run: (_input, { session }) =>
          Actions.call(Daemon.actions.restart, {}, session === undefined ? undefined : { session }),
        render: () =>
          "pico's restart has started. This run continues in the new pico once it is up.",
      },
    }),
});
