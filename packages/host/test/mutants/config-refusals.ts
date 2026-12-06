const set = "packages/host/src/config-set.test.ts";
const noEnabled = "refuses enabled among the settings whatever the plugin's schema accepts";
const valued = "refuses a plugin whose value in pico.toml is not a table";

export default [
  {
    id: "config_set's refusal of enabled names host's actions",
    file: "packages/host/src/config-plugin.ts",
    find: "turn the plugin on or off as a separate change",
    replace: "plugins_enable and plugins_disable turn a plugin on and off",
    catcher: { test: set, title: noEnabled },
  },
  {
    id: "config_set's refusal of a plugin entry that is not a table names host's actions",
    file: "packages/host/src/config-plugin.ts",
    find: "turn the plugin on or off to put a table in its place",
    replace: "plugins_enable and plugins_disable write a table in its place",
    catcher: { test: set, title: valued },
  },
];
