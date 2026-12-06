const list = "packages/host/src/plugins-list.test.ts";
const switches = "packages/host/src/plugins-switch.test.ts";
const hostPlugins = "packages/host/src/host-plugins.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const atStartup = "gives an afterStartup work that calls it at once the whole status table";
const pending = "says a restart is pending";
const written = "write enabled in the plugin's table, which the next boot reads";
const decodes = "enable only a plugin whose settings in pico.toml decode";
const unloaded = "disable a plugin that did not load but gave its id";
const alwaysOn = "stay on and take no settings";
const hidden = "offer none of their actions to the model";
const order = "list each core hook's handlers in the order they run";
const named =
  "boots with a directory plugin that has the id or the name of a plugin the host defines";
const resolved =
  "act, like config_get and config_set, on the plugin of the host or the builtin when a directory plugin has the same id";
const failsBoot =
  "fail the boot with HostPluginOff, naming the plugin and core's reason, when core does not start one";
const plugins = "packages/host/src/plugins-plugin.ts";
const watch = "packages/host/src/plugins-watch.test.ts";
const watched = "gives the plugins_list output first, then the new output after each";
const interruptedWrite =
  "gives the new output after a plugins_disable write whose caller is interrupted while pico.toml is being replaced";
const report = "packages/host/src/boot-report.ts";

export default [
  {
    id: "plugins_list reads the report without waiting for the host to build it",
    file: plugins,
    find: "const { report } = yield* Deferred.await(booted);",
    replace:
      'const polled = yield* Deferred.poll(booted); const { report } = polled._tag === "None" ? { report: { plugins: [], warnings: [] } } : yield* polled.value;',
    catcher: { test: list, title: atStartup },
  },
  {
    id: "plugins_list never says a restart is pending",
    file: plugins,
    find: "canonical(now.success.toml.document) !== canonical(boot.document)",
    replace: "false",
    catcher: { test: list, title: pending },
  },
  {
    id: "plugins_list fails when pico.toml no longer parses",
    file: plugins,
    find: "Result.isFailure(now) ||",
    replace: "",
    catcher: { test: list, title: pending },
  },
  {
    id: "plugins_hooks leaves out context.entry",
    file: plugins,
    find: '{ hook: "context.entry", handlers: context },',
    replace: "",
    catcher: { test: hostPlugins, title: order },
  },
  {
    id: "plugins_enable skips the settings check",
    file: plugins,
    find: "accepted(id, definition, settingsIn(tableOf(current))),",
    replace: "Effect.void,",
    catcher: { test: switches, title: decodes },
  },
  {
    id: "plugins_disable refuses a plugin that did not load",
    file: plugins,
    find: "Effect.flatMap(writable(plugins, id), () =>",
    replace: "Effect.flatMap(checkable(plugins, id), () =>",
    catcher: { test: switches, title: unloaded },
  },
  {
    id: "plugins_disable writes enabled = true",
    file: plugins,
    find: "switched(current, false)",
    replace: "switched(current, true)",
    catcher: { test: switches, title: written },
  },
  {
    id: "plugins_enable checks enabled as a setting",
    file: "packages/host/src/plugin-table.ts",
    find: '.filter(([key]) => key !== "enabled")',
    replace: ".filter(() => true)",
    catcher: { test: switches, title: written },
  },
  {
    id: "the action list of pico/plugins is offered to the model",
    file: "packages/host/src/api/plugins.ts",
    find: 'expose: "never",\n      output: PluginsView,',
    replace: 'expose: "eager",\n      output: PluginsView,',
    catcher: { test: hostPlugins, title: hidden },
  },
  {
    id: "config_get is offered to the model",
    file: "packages/host/src/api/config.ts",
    find: 'expose: "never",\n      input: Schema.Struct({ plugin: PluginId }),',
    replace: 'expose: "deferred",\n      input: Schema.Struct({ plugin: PluginId }),',
    catcher: { test: hostPlugins, title: hidden },
  },
  {
    id: "a plugin of the host can be switched",
    file: "packages/host/src/known-plugin.ts",
    find: '    plugin._tag === "Host"\n',
    replace: '    plugin._tag === "Nobody"\n',
    catcher: { test: switches, title: unloaded },
  },
  {
    id: "a plugin that did not load can be configured",
    file: "packages/host/src/known-plugin.ts",
    find: '    plugin._tag === "Loaded"\n      ? Effect.succeed(plugin.definition)',
    replace: "    true\n      ? Effect.succeed(plugin.definition)",
    catcher: { test: switches, title: unloaded },
  },
  {
    id: "a copy not named for its id hides the plugin it copies",
    file: "packages/host/src/known-plugin.ts",
    find: "else if (plugin.id !== undefined && !known.has(plugin.id))",
    replace: "else if (plugin.id !== undefined)",
    catcher: { test: switches, title: "when a copy of it sits in a directory not named for it" },
  },
  {
    id: "a table of a plugin of the host passes without a warning",
    file: report,
    find: "  table !== undefined &&\n",
    replace: "  false &&\n",
    catcher: { test: hostPlugins, title: alwaysOn },
  },
  {
    id: "enabled = false in a table of a plugin of the host passes without a warning",
    file: report,
    find: 'key === "enabled" && on === true',
    replace: 'key === "enabled"',
    catcher: { test: hostPlugins, title: alwaysOn },
  },
  {
    id: "a table of a plugin of the host warns as unknown",
    file: report,
    find: "[...hosted, ...found.flatMap((plugin) => idOf(plugin) ?? [])]",
    replace: "[...found.flatMap((plugin) => idOf(plugin) ?? [])]",
    catcher: { test: hostPlugins, title: alwaysOn },
  },
  {
    id: "the report leaves out the plugins of the host",
    file: report,
    find: "const report = { plugins: [...hostRows, ...foundRows], warnings };",
    replace: "const report = { plugins: foundRows, warnings };",
    catcher: { test: hostPlugins, title: alwaysOn },
  },
  {
    id: "a plugin may take the id of a plugin of the host",
    file: "packages/host/src/layer.ts",
    find: "idClashes([\n        ...atHost,\n",
    replace: "idClashes([\n",
    catcher: { test: conflict, title: named },
  },
  {
    id: "a plugin may take the name of a plugin of the host",
    file: "packages/host/src/layer.ts",
    find: "nameClashes([...atHost, ...startedAt(settled)])",
    replace: "nameClashes(startedAt(settled))",
    catcher: { test: conflict, title: named },
  },
  {
    id: "a directory plugin with the id of a builtin or a plugin of the host takes its place in config_set and plugins_enable",
    file: "packages/host/src/known-plugin.ts",
    find: '    if (plugin.source._tag === "Directory" && duplicates.has(plugin.source.dir)) continue;\n',
    replace: "",
    catcher: { test: switches, title: resolved },
  },
  {
    id: "a restart is pending only when a plugin's table changed",
    file: "packages/host/src/api/pico-toml.ts",
    find: "    document: parsed.success,\n",
    replace: "    document: {},\n",
    catcher: { test: list, title: pending },
  },
  {
    id: "a plugin of the host that core turned off still boots",
    file: report,
    find: ": Effect.fail(new HostPluginOff({ id, reason: status.reason })),",
    replace: ': Effect.succeed<PluginReport>({ _tag: "Host", id, status }),',
    catcher: { test: hostPlugins, title: failsBoot },
  },
  {
    id: "the boot fails for a plugin of the host with an error that is not HostPluginOff",
    file: report,
    find: ": Effect.fail(new HostPluginOff({ id, reason: status.reason })),",
    replace:
      ': Effect.fail(Object.assign(new Error(new HostPluginOff({ id, reason: status.reason }).message), { _tag: "HostPluginOff", id, reason: status.reason })),',
    catcher: { test: hostPlugins, title: failsBoot },
  },
  {
    id: "the boot failure for a plugin of the host leaves out core's reason",
    file: report,
    find: "but ${Core.offMessage(this.reason)}",
    replace: "but it is off",
    catcher: { test: hostPlugins, title: failsBoot },
  },
  {
    id: "plugins_watch never pushes after its first item",
    file: "packages/host/src/config-file.ts",
    find: "yield* fs.rename(temporary, target).pipe(Effect.uninterruptible, Effect.ensuring(wrote));",
    replace: "yield* fs.rename(temporary, target).pipe(Effect.uninterruptible);",
    catcher: { test: watch, title: watched },
  },
  {
    id: "plugins_watch misses a write whose caller is interrupted while pico.toml is being replaced",
    file: "packages/host/src/config-file.ts",
    find: "yield* fs.rename(temporary, target).pipe(Effect.uninterruptible, Effect.ensuring(wrote));",
    replace:
      "yield* fs.rename(temporary, target).pipe(Effect.uninterruptible);\n          yield* wrote;",
    catcher: { test: watch, title: interruptedWrite },
  },
  {
    id: "plugins_watch rereads pico.toml before the rename of a write whose caller is interrupted lands",
    file: "packages/host/src/config-file.ts",
    find: ".pipe(Effect.uninterruptible, Effect.ensuring(wrote));",
    replace: ".pipe(Effect.ensuring(wrote));",
    catcher: { test: watch, title: interruptedWrite },
  },
  {
    id: "plugins_watch holds every write for a subscriber that stops pulling",
    file: "packages/host/src/config-file.ts",
    find: "PubSub.sliding<void>({ capacity: 1, replay: 1 })",
    replace: "PubSub.unbounded<void>({ replay: 1 })",
    catcher: {
      test: watch,
      title: "holds at most one write for a subscriber that stops pulling",
    },
  },
  {
    id: "plugins_watch stops pushing to every subscriber once one stops pulling",
    file: "packages/host/src/config-file.ts",
    find: "PubSub.sliding<void>({ capacity: 1, replay: 1 })",
    replace: "PubSub.dropping<void>({ capacity: 1, replay: 1 })",
    catcher: {
      test: watch,
      title: "keeps pushing to a subscriber while another subscriber stops pulling",
    },
  },
  {
    id: "plugins_watch gives a subscriber nothing until the next write",
    file: "packages/host/src/config-file.ts",
    find: "{ capacity: 1, replay: 1 }",
    replace: "{ capacity: 1 }",
    catcher: { test: watch, title: watched },
  },
  {
    id: "plugins_watch gives a subscriber nothing before the first write",
    file: "packages/host/src/config-file.ts",
    find: "    yield* wrote;\n",
    replace: "",
    catcher: { test: watch, title: watched },
  },
  {
    id: "plugins_watch pushes after a write that leaves its value as it was",
    file: plugins,
    find: "              Stream.changes,\n",
    replace: "",
    catcher: { test: watch, title: watched },
  },
  {
    id: "plugins_watch pushes only the boot report",
    file: plugins,
    find: "              Stream.mapEffect(() => listed),\n",
    replace:
      "              Stream.take(1),\n              Stream.mapEffect(() => listed),\n              Stream.concat(Stream.never),\n",
    catcher: { test: watch, title: watched },
  },
  {
    id: "@pico/host/api loads @pico/core",
    file: "packages/host/src/api/plugins.ts",
    find: 'import * as Schema from "effect/Schema";',
    replace: 'import * as Schema from "effect/Schema";\nimport "@pico/core";',
    catcher: {
      test: "apps/cli/src/module-graph.test.ts",
      title: "loads @pico/host/api and @pico/protocol, and no module of @pico/core",
    },
  },
  {
    id: "an off plugin's report leaves out why it is off",
    file: "packages/host/src/api/plugin-report.ts",
    find: 'Schema.TaggedStruct("Off", { reason: Schema.Union([HostOffReason, CoreOffReason]) })',
    replace: 'Schema.TaggedStruct("Off", {})',
    catcher: { test: "apps/cli/src/plugins.test.ts", title: "status shows why a plugin is off" },
  },
  {
    id: "host's WriteResult gains a tag the cli has no text for",
    file: "packages/host/src/api/write-result.ts",
    find: '  Schema.TaggedStruct("Conflict", { revision: Revision }),\n',
    replace:
      '  Schema.TaggedStruct("Conflict", { revision: Revision }),\n  Schema.TaggedStruct("Unchanged", { revision: Revision }),\n',
    catcher: {
      typecheck: "apps/cli/src/plugins-command.ts",
      line: "): Effect.Effect<string, Refused> => {",
    },
  },
  {
    id: "host's plugin status gains a tag the cli has no text for",
    file: "packages/host/src/api/plugin-report.ts",
    find: '  Schema.TaggedStruct("On", {}),\n',
    replace: '  Schema.TaggedStruct("On", {}),\n  Schema.TaggedStruct("Starting", {}),\n',
    catcher: {
      typecheck: "apps/cli/src/plugins-text.ts",
      line: "): { readonly word: string; readonly why: ReadonlyArray<string> } => {",
    },
  },
];
