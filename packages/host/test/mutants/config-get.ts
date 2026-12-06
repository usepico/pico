const get = "packages/host/src/config-get.test.ts";
const onlyOn = "answers the settings a plugin started with only while core has it on";
const atStartup =
  "gives an afterStartup work that calls it at once the settings of a plugin core turned on";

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
    find: "plugins: knownPlugins(hosted, found, duplicates),",
    replace: "plugins: knownPlugins(hosted, [], duplicates),",
    catcher: { test: get, title: onlyOn },
  },
  {
    id: "config_get answers without waiting for the host to build its report",
    file: "packages/host/src/config-plugin.ts",
    find: "return Effect.flatMap(Deferred.await(booted), ({ settings }) =>",
    replace:
      'return Effect.flatMap(Effect.flatMap(Deferred.poll(booted), (polled) => polled._tag === "None" ? Effect.succeed({ settings: new Map() }) : polled.value), ({ settings }) =>',
    catcher: { test: get, title: atStartup },
  },
];
