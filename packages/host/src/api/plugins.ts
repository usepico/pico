import * as Schema from "effect/Schema";
import { Action, Plugin, PluginId, Rule } from "@pico/plugin-api";
import { BootWarning } from "./boot-warning.ts";
import { PluginReport } from "./plugin-report.ts";
import { WriteResult } from "./write-result.ts";

const Switch = Schema.Struct({ plugin: PluginId });

const HookView = Schema.Struct({
  hook: Schema.Literals(["context.init", "context.entry", "action.call"]),
  handlers: Schema.Array(Schema.Struct({ plugin: PluginId, rule: Schema.optionalKey(Rule) })),
});

const PluginsView = Schema.Struct({
  plugins: Schema.Array(PluginReport),
  warnings: Schema.Array(BootWarning),
  restartPending: Schema.Boolean,
});

export const Plugins = Plugin.api("pico/plugins", {
  actions: {
    list: Action.query({
      description:
        "List every plugin the host found with whether it is on and why it is off, the warnings of the boot, and whether pico.toml changed since boot.",
      expose: "never",
      output: PluginsView,
    }),
    watch: Action.query({
      description:
        "Stream the plugins_list output: its value now, then each new value after a config_* or plugins_* action writes pico.toml.",
      stream: true,
      output: PluginsView,
    }),
    hooks: Action.query({
      description: "List the handlers of each core hook in the order they run.",
      expose: "never",
      output: Schema.Array(HookView),
    }),
    enable: Action.command({
      description:
        "Write enabled = true in a plugin's table in pico.toml, after its settings there decode. Takes effect at the next restart.",
      expose: "never",
      input: Switch,
      output: WriteResult,
    }),
    disable: Action.command({
      description:
        "Write enabled = false in a plugin's table in pico.toml. Takes effect at the next restart.",
      expose: "never",
      input: Switch,
      output: WriteResult,
    }),
  },
});
