const get = "packages/host/src/config-get.test.ts";
const onlyOn = "answers the settings a plugin started with only while core has it on";

export default [
  {
    id: "config_get answers the settings of a plugin the host started and core turned off",
    file: "packages/host/src/boot-report.ts",
    find: 'plan._tag === "Start" && statuses.get(plan.definition.api.id)?._tag === "On"',
    replace: 'plan._tag === "Start"',
    catcher: { test: get, title: onlyOn },
  },
  {
    id: "a plugin that loaded is unknown to config_get",
    file: "packages/host/src/known-plugin.ts",
    find: '      known.set(plugin.definition.api.id, { _tag: "Loaded", definition: plugin.definition });\n',
    replace: "      void plugin;\n",
    catcher: { test: get, title: onlyOn },
  },
  {
    id: "config_get knows only the host's own plugins",
    file: "packages/host/src/layer.ts",
    find: "plugins: knownPlugins(hosted, found),",
    replace: "plugins: knownPlugins(hosted, []),",
    catcher: { test: get, title: onlyOn },
  },
];
