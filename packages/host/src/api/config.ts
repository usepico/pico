import * as Schema from "effect/Schema";
import { Action, Plugin, PluginId } from "@pico/plugin-api";
import { Revision } from "./revision.ts";
import { TomlTable } from "./toml-table.ts";
import { WriteResult } from "./write-result.ts";

const ConfigView = Schema.Struct({
  table: Schema.Json,
  revision: Revision,
  settings: Schema.optionalKey(Schema.Json),
  restartPending: Schema.Boolean,
});

export const Config = Plugin.api("pico/config", {
  actions: {
    get: Action.query({
      description:
        "Read a plugin's table in pico.toml as the file holds it now, its revision, the settings the host started the plugin with, and whether the table changed since boot.",
      expose: "never",
      input: Schema.Struct({ plugin: PluginId }),
      output: ConfigView,
    }),
    set: Action.command({
      description:
        "Replace a plugin's settings in pico.toml, keeping comments and its enabled key, after its settings schema accepts them. Conflicts when the table changed since the revision was read. Takes effect at the next restart.",
      expose: "never",
      input: Schema.Struct({ plugin: PluginId, settings: TomlTable, revision: Revision }),
      output: WriteResult,
    }),
  },
});
