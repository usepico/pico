const pico = "apps/daemon/src/pico-plugin.test.ts";
const restart = "apps/daemon/src/pico-restart.test.ts";
const offered = "is off by default, so a model is offered no pico";
const writes = "lists plugins, reads a plugin's table, and writes its settings into pico.toml";
const ownTable = "refuses every write to pico/pico's own table before host runs";
const stale = "fails a write whose revision is stale";
const rule = "keeps the model as the root of the config_set it makes through pico/pico";
const badToml = "refuses pico_restart while pico.toml holds what boot refuses or cannot be read";
const unsupervised = "refuses pico_restart with the reason when no supervisor answers";
const restarted = "restarts pico for a model";
const notTable = "refuses pico_restart while pico.toml's plugins key is not a table";

export default [
  {
    id: "the daemon hands host no pico/pico",
    file: "apps/daemon/src/daemon.ts",
    find: "const builtins = [daemonPlugin(home, services), picoPlugin];",
    replace: "const builtins = [daemonPlugin(home, services)];",
    catcher: { test: pico, title: offered },
  },
  {
    id: "pico/pico is on by default",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "  defaultEnabled: false,\n",
    replace: "  defaultEnabled: true,\n",
    catcher: { test: pico, title: offered },
  },
  {
    id: "pico_config-get is never offered to a model",
    file: "apps/daemon/src/pico-plugin.ts",
    find: '"config-get": Action.query({\n',
    replace: '"config-get": Action.query({\n      expose: "never",\n',
    catcher: { test: pico, title: offered },
  },
  {
    id: "pico/pico writes its own table",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "(plugin === Pico.id ? Effect.fail(ownTable) : Effect.void)",
    replace: "Effect.void",
    catcher: { test: pico, title: ownTable },
  },
  {
    id: "pico_plugins-enable writes pico/pico's own table",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "          othersOnly(plugin).pipe(\n            Effect.andThen(Actions.call(Plugins.actions.enable, { plugin })),\n",
    replace:
      "          Effect.void.pipe(\n            Effect.andThen(Actions.call(Plugins.actions.enable, { plugin })),\n",
    catcher: { test: pico, title: ownTable },
  },
  {
    id: "a write to a plugin's table reads as written when it conflicted",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "      : Effect.fail(ActionFailed.failed(conflict(result.revision)));",
    replace: "      : Effect.succeed({ plugin, revision: result.revision });",
    catcher: { test: pico, title: stale },
  },
  {
    id: "a written table's result leaves out that it takes effect after pico_restart",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "${when} after pico_restart.",
    replace: "${when} now.",
    catcher: { test: pico, title: writes },
  },
  {
    id: "pico_plugins-disable's result says it turns the plugin on",
    file: "apps/daemon/src/pico-plugin.ts",
    find: 'takesEffect("turns off", "It stops")',
    replace: 'takesEffect("turns on", "It starts")',
    catcher: { test: pico, title: ownTable },
  },
  {
    id: "pico_config-set reads a write a rule blocked as written",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "            Effect.andThen(Actions.call(Config.actions.set, input)),\n",
    replace:
      '            Effect.andThen(\n              Actions.call(Config.actions.set, input).pipe(Effect.catch(() => Effect.succeed({ _tag: "Written" as const, revision: input.revision }))),\n            ),\n',
    catcher: { test: pico, title: rule },
  },
  {
    id: "pico_restart answers without restarting",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "run: () => Actions.call(Daemon.actions.restart, {}),",
    replace: "run: () => Effect.succeed({ launch: 2 }),",
    catcher: { test: restart, title: restarted },
  },
  {
    id: "daemon_restart skips the pico.toml check",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: "              yield* checkedPicoToml(home);\n",
    replace: "",
    catcher: { test: restart, title: notTable },
  },
  {
    id: "daemon_restart checks only that pico.toml parses",
    file: "packages/host/src/api/pico-toml.ts",
    find: "  if (!isTable(plugins))\n",
    replace: "  if (false)\n",
    catcher: { test: restart, title: notTable },
  },
  {
    id: "daemon_restart's refusal leaves out the line",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: "  at === undefined ? [] : [",
    replace: "  at !== undefined ? [] : [",
    catcher: { test: pico, title: badToml },
  },
  {
    id: "daemon_restart restarts a daemon whose pico.toml cannot be read",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: "        notRestarted(`cannot read ${file}: ${error.message}\\n${fixFirst}`),\n",
    replace: "        notRestarted(`${file}: ${error.message}`),\n",
    catcher: { test: pico, title: badToml },
  },
  {
    id: "daemon_restart's refusal leaves out why no supervisor answers",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: "Effect.mapError(({ message }) => notRestarted(message)),",
    replace: 'Effect.mapError(() => notRestarted("no supervisor answers")),',
    catcher: { test: pico, title: unsupervised },
  },
  {
    id: "daemon_status reads a supervisor that answers as none",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: '              Effect.map((status) => ({ _tag: "Supervised" as const, status })),\n',
    replace:
      '              Effect.map(() => ({ _tag: "Unsupervised" as const, reason: "NoAnswer" as const, message: "" })),\n',
    catcher: { test: restart, title: notTable },
  },
  {
    id: "daemon_status fails when no supervisor answers",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: '              Effect.catchTag("NoSupervisor", ({ reason, message }) =>\n',
    replace:
      '              Effect.catchTag("NoSupervisor", ({ reason, message }) => true ? Effect.die(reason) :\n',
    catcher: { test: pico, title: unsupervised },
  },
  {
    id: "pico_config-set passes enabled on to host",
    file: "apps/daemon/src/pico-plugin.ts",
    find: '  Object.hasOwn(settings, "enabled")\n',
    replace: "  false\n",
    catcher: { test: pico, title: ownTable },
  },
];
