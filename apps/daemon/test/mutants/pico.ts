const pico = "apps/daemon/src/pico-plugin.test.ts";
const restart = "apps/daemon/src/pico-restart.test.ts";
const offered = "is off by default, so a model is offered no pico";
const writes = "lists plugins, reads a plugin's table, and writes its settings into pico.toml";
const ownTable = "refuses every write to pico/pico's own table before host runs";
const stale = "fails a write whose revision is stale";
const meanwhile = "fails a write during which pico.toml changed elsewhere as one to call again";
const rule = "keeps the model as the root of the config_set it makes through pico/pico";
const badToml = "refuses pico_restart while pico.toml holds what boot refuses or cannot be read";
const unsupervised = "refuses pico_restart with the reason when no supervisor answers";
const restarted = "restarts pico for a model";
const notTable = "refuses pico_restart while pico.toml's plugins key is not a table";
const twice = "restarts pico once for two pico_restart calls in one reply";
const hold = "apps/daemon/src/restart-hold.test.ts";
const frozen = "lets the run go on in the same daemon after 5 seconds";
const early = "records the restart's success when SIGTERM reaches the daemon before";
const echoed = "keeps the supervisor's token out of the model's failure and out of pico.db";
const hookCall =
  "also none that another plugin's action.call hook ordered before pico/daemon's calls";
const hookEntry = "keeps holding the old daemon while it shuts down";
const clientCall = "lets a client's call through while it holds the runs";
const bystander =
  "another plugin's work calls an action in its session before the supervisor answers";

export default [
  {
    id: "the daemon hands host no pico/pico",
    file: "apps/daemon/src/daemon.ts",
    find: "const builtins = [daemonPlugin(home, services, hold), picoPlugin, ",
    replace: "const builtins = [daemonPlugin(home, services, hold), ",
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
    id: "pico_config-set writes pico/pico's own table",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "          othersOnly(input.plugin).pipe(\n",
    replace: "          Effect.void.pipe(\n",
    catcher: { test: pico, title: ownTable },
  },
  {
    id: "pico_plugins-disable writes pico/pico's own table",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "          othersOnly(plugin).pipe(\n            Effect.andThen(Actions.call(Plugins.actions.disable, { plugin })),\n",
    replace:
      "          Effect.void.pipe(\n            Effect.andThen(Actions.call(Plugins.actions.disable, { plugin })),\n",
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
    id: "a write that met another edit of pico.toml reads as a stale revision",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "                now === input.revision\n",
    replace: "                false\n",
    catcher: { test: pico, title: meanwhile },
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
    id: "a model's next call runs while the supervisor restarts the daemon",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: "              hold.step({ session: call.session, root: call.root }),\n",
    replace: "              Effect.void,\n",
    catcher: { test: restart, title: twice },
  },
  {
    id: "the run calls the model again while the supervisor restarts the daemon",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: "              Effect.as(hold.step({ session: context.session.id, root: undefined }), context),\n",
    replace: "              Effect.succeed(context),\n",
    catcher: { test: restart, title: restarted },
  },
  {
    id: "the hold after a restart never ends",
    file: "apps/daemon/src/restart-hold.ts",
    find: "          if (left <= 0) return;\n",
    replace: "          if (left <= 0) yield* Effect.never;\n",
    catcher: { test: hold, title: frozen },
  },
  {
    id: "a step in the session that asked frees it before the supervisor answers",
    file: "apps/daemon/src/restart-hold.ts",
    find: '            (state, asker) => state === "Answered" && reaches(step, asker) && owed.delete(asker),\n',
    replace: "            (state, asker) => reaches(step, asker) && owed.delete(asker),\n",
    catcher: { test: hold, title: bystander },
  },
  {
    id: "shutdown stops a run whose restart call has not returned",
    file: "apps/daemon/src/daemon.ts",
    find: "    yield* Effect.addFinalizer(() => hold.reached);\n",
    replace: "",
    catcher: { test: hold, title: early },
  },
  {
    id: "daemon_restart forgets which run asked for it",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: '                  call.root._tag === "Model"\n',
    replace: "                  false\n",
    catcher: { test: hold, title: early },
  },
  {
    id: "pico_restart leaves its session out of daemon_restart",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "session === undefined ? undefined : { session }",
    replace: "undefined",
    catcher: { test: hold, title: early },
  },
  {
    id: "the supervisor client passes on the text of an answer to a request with the token",
    file: "packages/protocol/src/supervisor-client.ts",
    find: "const answer = `the program on port ${port} answered ${response.status}`;",
    replace:
      'const answer = `the program on port ${port} answered ${response.status}: ${yield* Effect.orElseSucceed(response.text, () => "")}`;',
    catcher: { test: pico, title: echoed },
  },
  {
    id: "pico_restart answers without restarting",
    file: "apps/daemon/src/pico-plugin.ts",
    find: "Actions.call(Daemon.actions.restart, {}, session === undefined ? undefined : { session }),",
    replace: "Effect.succeed({ launch: 2 }),",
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
    find: "      : `${message}. pico restarts itself only through a supervisor that answers; ask the user to restart pico.`,",
    replace: "      : `no supervisor answers.`,",
    catcher: { test: pico, title: unsupervised },
  },
  {
    id: "the hold after a restart holds only the calls a model makes",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: 'const runWork: Rule = { _tag: "Not", rule: { _tag: "Eq", target: "/root/_tag", is: "Client" } };',
    replace: 'const runWork: Rule = { _tag: "Eq", target: "/by/_tag", is: "Model" };',
    catcher: { test: restart, title: hookCall },
  },
  {
    id: "the hold after a restart also holds the calls a person makes through a client",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: 'const runWork: Rule = { _tag: "Not", rule: { _tag: "Eq", target: "/root/_tag", is: "Client" } };',
    replace: 'const runWork: Rule = { _tag: "And", rules: [] };',
    catcher: { test: hold, title: clientCall },
  },
  {
    id: "the hold lapses on its own deadline while shutdown waits for the run that asked",
    file: "apps/daemon/src/restart-hold.ts",
    find: '      yield* set({ _tag: "Closing" });\n',
    replace: "",
    catcher: { test: restart, title: hookEntry },
  },
  {
    id: "a call made under the reply that asked for the restart leaves shutdown waiting",
    file: "apps/daemon/src/restart-hold.ts",
    find: '  (step.root?._tag === "Model" && step.root.reply === asker.reply);',
    replace: "  false;",
    catcher: { test: restart, title: hookCall },
  },
  {
    id: "the hold never lets go once shutdown has waited for the run that asked",
    file: "apps/daemon/src/restart-hold.ts",
    find: "      yield* lapsing(closeMargin);\n",
    replace: "",
    catcher: { test: restart, title: hookCall },
  },
  {
    id: "daemon_restart words a stopping supervisor as one that does not answer",
    file: "apps/daemon/src/daemon-plugin.ts",
    find: '    reason === "Stopping"\n',
    replace: "    false\n",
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
