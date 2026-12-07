const restarts = "apps/cli/src/daemon-restart.test.ts";
const statuses = "apps/cli/src/daemon-status.test.ts";
const loginItem = "apps/cli/src/daemon-login-item.test.ts";
const badToml = "refuses a pico.toml that does not parse";
const notTable = "refuses a pico.toml whose plugins key is not a table";
const offAtBoot = "waits until the new daemon is up";
const notStarted = "exits 1 with what status shows";
const superseded = "ends both restarts";
const upAlone = "prints the up line alone";
const statusUp = "shows the login item, the supervisor, and the daemon up";
const crashLoop = "shows a daemon backing off in a crash loop";
const configStop = "shows a daemon stopped on exit 78";
const noSupervisor = "exits 69 from status and restart";
const startStop = "start writes the plist and bootstraps it";
const restartStarts = "restart does what start does";
const fallbackRefuses = "restart with no supervisor and no loaded login item refuses";
const bounded = "start exits 69 when the daemon it finds up does not answer plugins_list";
const silentLoginItem = "when launchd runs a supervisor that does not answer";
const stopping = "exits 69 from status, restart and start while the supervisor stops";
const caret = "puts the caret of a pico.toml refusal under its column";
const failedFallback = "restart says it starts the daemon before it does what start does";
const millis = "prints a wait under a second in milliseconds";

const bootStep = "shows the boot step the daemon is at while it starts";
const longBoot = "waits as long as the new daemon keeps reporting boot steps";
const ctrlC = "ends its wait for the new daemon on Ctrl-C with exit 130";
const replaced =
  "follows a supervisor that replaced the one that took the restart under the same pid";
export default [
  {
    id: "a refused daemon command exits 70",
    file: "apps/cli/src/exit-code.ts",
    find: "failure instanceof Refused || failure instanceof CommandFailed",
    replace: "failure instanceof Refused",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "a refused daemon command prints its cause",
    file: "apps/cli/src/exit-code.ts",
    find: "    failure instanceof Unavailable ||\n    failure instanceof CommandFailed\n",
    replace: "    failure instanceof Unavailable\n",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "daemon has no restart command",
    file: "apps/cli/src/daemon-command.ts",
    find: "[startCommand, stopCommand, restartCommand, statusCommand, infoCommand]",
    replace: "[startCommand, stopCommand, statusCommand, infoCommand]",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "restart skips the pico.toml check",
    file: "apps/cli/src/restart-command.ts",
    find: "    yield* parsedPicoToml(dir);\n",
    replace: "",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "a pico.toml that does not parse restarts the daemon anyway",
    file: "apps/cli/src/pico-toml-check.ts",
    find: "    if (Result.isFailure(parsed))\n",
    replace: "    if (Result.isFailure(parsed) && false)\n",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "the pico.toml refusal leaves out the line's text",
    file: "apps/cli/src/pico-toml-check.ts",
    find: "    `  ${line} | ${source}`,\n",
    replace: "",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "a missing pico.toml refuses the restart",
    file: "packages/host/src/api/pico-toml.ts",
    find: 'Effect.catchIf(isNotFound, () => Effect.succeed(""))',
    replace: "Effect.tap(() => Effect.void)",
    catcher: { test: restarts, title: superseded },
  },
  {
    id: "restart prints the daemon before it is up",
    file: "apps/cli/src/daemon-up.ts",
    find: '      if (status.state === "up" && status.launch >= awaited.launch) return status;\n',
    replace: "      return status as never;\n",
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "restart keeps waiting on a launch that failed",
    file: "apps/cli/src/daemon-up.ts",
    find: "      if (failedLaunch(status, awaited.launch))\n",
    replace: "      if (failedLaunch(status, awaited.launch) && false)\n",
    catcher: { test: restarts, title: notStarted },
  },
  {
    id: "the cli never loads @pico/host/api",
    file: "apps/cli/src/host-api.ts",
    find: 'Effect.promise(() => import("@pico/host/api"))',
    replace: 'Effect.die(new Error("@pico/host/api is not loaded"))',
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "restart leaves out the plugins that are off",
    file: "apps/cli/src/daemon-up.ts",
    find: ", ...offPluginsLines(list)]",
    replace: "]",
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "every plugin reads as on",
    file: "apps/cli/src/plugins-text.ts",
    find: '    row.status._tag === "On" || row.status.reason._tag === "Disabled"\n      ? []',
    replace: "    true\n      ? []",
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "restart lists the plugins turned off on purpose",
    file: "apps/cli/src/plugins-text.ts",
    find: '    row.status._tag === "On" || row.status.reason._tag === "Disabled"\n',
    replace: '    row.status._tag === "On"\n',
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "restart says every plugin is on when none is off against the user's wish",
    file: "apps/cli/src/plugins-text.ts",
    find: "off.length === 0 ? [] :",
    replace: 'off.length === 0 ? ["every plugin is on"] :',
    catcher: { test: restarts, title: upAlone },
  },
  {
    id: "an up daemon's status leaves out its url",
    file: "apps/cli/src/status-lines.ts",
    find: "up, pid ${status.pid}, ${status.url}, up for",
    replace: "up, pid ${status.pid}, up for",
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "a daemon backing off reads as starting",
    file: "apps/cli/src/status-lines.ts",
    find: '    case "backoff":\n      return `backing off',
    replace: '    case "backoff":\n      return `starting; backing off',
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "a stopped daemon reads as backing off",
    file: "apps/cli/src/status-lines.ts",
    find: '      return "stopped on a config error; fix it, then run pico-agent daemon restart";',
    replace: '      return "backing off after a failure";',
    catcher: { test: statuses, title: configStop },
  },
  {
    id: "a crash loop never shows",
    file: "apps/cli/src/status-lines.ts",
    find: '${status.crashLoop ? ", a crash loop" : ""}',
    replace: "",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "the last failure leaves out its stderr",
    file: "apps/cli/src/status-lines.ts",
    find: "    ...failure.stderr\n",
    replace: "    ...[]\n",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "the last failure shows while the daemon is up",
    file: "apps/cli/src/status-lines.ts",
    find: 'if (failure === null || status.state === "up") return [];',
    replace: "if (failure === null) return [];",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "seconds read as minutes",
    file: "apps/cli/src/duration-text.ts",
    find: "  if (seconds < 60) return `${seconds}s`;\n",
    replace: "  if (seconds < 60) return `${seconds} min`;\n",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "the supervisor never gets the token",
    file: "packages/protocol/src/supervisor-client.ts",
    find: "      HttpClientRequest.bearerToken(token),\n",
    replace: "      HttpClientRequest.bearerToken(`${token}x`),\n",
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "a missing control.json reads as one that cannot be read",
    file: "packages/protocol/src/supervisor-client.ts",
    find: 'error.reason._tag === "NotFound" ? `there is no ${file}` : `cannot read ${file}`',
    replace: "`cannot read ${file}`",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "a port that never answers is a defect",
    file: "packages/protocol/src/supervisor-client.ts",
    find: '      orElse: () => Effect.fail(new NoAnswer({ why: "no answer within 3s" })),',
    replace: '      orElse: () => Effect.die(new Error("no answer within 3s")),',
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "status prints nothing when no supervisor answers",
    file: "apps/cli/src/status-command.ts",
    find: 'Effect.andThen(print(found.join("\\n")), Effect.fail(withNextStep(error, loginItem.job)))',
    replace: "Effect.fail(withNextStep(error, loginItem.job))",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "status leaves out the login item",
    file: "apps/cli/src/status-command.ts",
    find: "    const found = [`home: ${dir}`, `login item: ${loginItem.text}`];\n",
    replace: "    const found = [`home: ${dir}`];\n",
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "a running job reads as not running",
    file: "apps/cli/src/status-command.ts",
    find: "      onSome: (pid) => `loaded, launchd runs pid ${pid} (${agent.label})`,",
    replace: "      onSome: () => `loaded, not running (${agent.label})`,",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "restart without a supervisor exits 69 though no login item is loaded",
    file: "apps/cli/src/restart-command.ts",
    find: 'if (job._tag === "Loaded")',
    replace: 'if (job._tag === "Loaded" || true)',
    catcher: { test: loginItem, title: restartStarts },
  },
  {
    id: "restart without a supervisor starts over a loaded login item",
    file: "apps/cli/src/restart-command.ts",
    find: 'if (job._tag === "Loaded")',
    replace: 'if (job._tag === "NotLoaded")',
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "the restart that starts the daemon does not say why",
    file: "apps/cli/src/restart-command.ts",
    find: "    yield* print(`no login item is loaded for ${dir}, starting it`);\n",
    replace: "",
    catcher: { test: loginItem, title: restartStarts },
  },
  {
    id: "restart checks pico.toml only when a supervisor answers",
    file: "apps/cli/src/restart-command.ts",
    find: "    yield* parsedPicoToml(dir);\n    const restarting = yield* Effect.result(requestRestart(dir));\n",
    replace:
      '    const restarting = yield* Effect.result(requestRestart(dir));\n    if (restarting._tag === "Success") yield* parsedPicoToml(dir);\n',
    catcher: { test: loginItem, title: fallbackRefuses },
  },
  {
    id: "restart starts the daemon only when there is no control.json",
    file: "apps/cli/src/restart-command.ts",
    find: '    if (process.platform !== "darwin" || unanswered.reason === "Stopping")\n',
    replace:
      '    if (\n      process.platform !== "darwin" ||\n      unanswered.reason === "Stopping" ||\n      !unanswered.message.includes(": there is no ")\n    )\n',
    catcher: { test: loginItem, title: fallbackRefuses },
  },
  {
    id: "plugins_list after ready has no bound",
    file: "apps/cli/src/daemon-up.ts",
    find: "      duration: listWithin,",
    replace: "      duration: listWithin * 100,",
    catcher: { test: loginItem, title: bounded },
  },
  {
    id: "a daemon that does not answer plugins_list is a refusal",
    file: "apps/cli/src/daemon-up.ts",
    find: "          new Unavailable({\n            message: `the daemon did not answer plugins_list",
    replace:
      "          new CommandFailed({\n            message: `the daemon did not answer plugins_list",
    catcher: { test: loginItem, title: bounded },
  },
  {
    id: "the hint says to start a login item that launchd runs",
    file: "apps/cli/src/daemon-up.ts",
    find: "      pid === undefined\n        ? `${unanswered.message}; start it",
    replace: "      true\n        ? `${unanswered.message}; start it",
    catcher: { test: loginItem, title: silentLoginItem },
  },
  {
    id: "the pico.toml refusal has no caret under the column",
    file: "apps/cli/src/pico-toml-check.ts",
    find: '    `  ${" ".repeat(line.length)} | ${caretPadding(source.slice(0, at.column - 1))}^`,\n',
    replace: "",
    catcher: { test: restarts, title: badToml },
  },
  {
    id: "a stopping supervisor's refusal leaves out that it is stopping",
    file: "packages/protocol/src/supervisor-client.ts",
    find: "${answer}: the supervisor is stopping",
    replace: "${answer}",
    catcher: { test: statuses, title: stopping },
  },
  {
    id: "the caret pads one space per UTF-16 unit of the line",
    file: "apps/cli/src/pico-toml-check.ts",
    find: "${caretPadding(source.slice(0, at.column - 1))}^",
    replace: '${" ".repeat(at.column - 1)}^',
    catcher: { test: restarts, title: caret },
  },
  {
    id: "a stopping supervisor reads as one that does not answer",
    file: "packages/protocol/src/supervisor-client.ts",
    find: 'Option.exists(refusal, ({ reason }) => reason === "stopping")',
    replace: "false",
    catcher: { test: statuses, title: stopping },
  },
  {
    id: "status tells a stopping supervisor's caller to start it",
    file: "apps/cli/src/daemon-up.ts",
    find: 'if (job === undefined || unanswered.reason === "Stopping")',
    replace: "if (job === undefined)",
    catcher: { test: statuses, title: stopping },
  },
  {
    id: "restart starts the daemon while the supervisor stops",
    file: "apps/cli/src/restart-command.ts",
    find: '    if (process.platform !== "darwin" || unanswered.reason === "Stopping")\n',
    replace: '    if (process.platform !== "darwin")\n',
    catcher: { test: statuses, title: stopping },
  },
  {
    id: "the restart that starts the daemon says so only once it is up",
    file: "apps/cli/src/restart-command.ts",
    find: "    yield* print(`no login item is loaded for ${dir}, starting it`);\n    yield* started(dir, agent, job);\n",
    replace:
      "    yield* started(dir, agent, job);\n    yield* print(`no login item is loaded for ${dir}, starting it`);\n",
    catcher: { test: loginItem, title: failedFallback },
  },
  {
    id: "status leaves the login item out of the next step",
    file: "apps/cli/src/status-command.ts",
    find: "Effect.fail(withNextStep(error, loginItem.job))",
    replace: "Effect.fail(withNextStep(error, undefined))",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "the supervisor client goes through HTTP_PROXY",
    file: "packages/protocol/src/supervisor-client.ts",
    find: 'const localOnly: BunFetchRequestInit = { redirect: "manual", proxy: false };',
    replace: 'const localOnly: BunFetchRequestInit = { redirect: "manual" };',
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "the supervisor client follows redirects",
    file: "packages/protocol/src/supervisor-client.ts",
    find: 'const localOnly: BunFetchRequestInit = { redirect: "manual", proxy: false };',
    replace: "const localOnly: BunFetchRequestInit = { proxy: false };",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "a wait under a second prints a space before ms",
    file: "apps/cli/src/duration-text.ts",
    find: "  if (seconds < 1) return `${millis}ms`;\n",
    replace: "  if (seconds < 1) return `${millis} ms`;\n",
    catcher: { test: statuses, title: millis },
  },
  {
    id: "status leaves out the boot step of a starting daemon",
    file: "apps/cli/src/status-lines.ts",
    find: '    ? [`boot step: "${status.bootStep}"`]\n',
    replace: "    ? []\n",
    catcher: { test: statuses, title: bootStep },
  },
  {
    id: "restart gives up on a new daemon after 5 s of polls",
    file: "apps/cli/src/daemon-up.ts",
    find: "    while (true) {\n",
    replace: "    for (let polls = 0; polls < 50; polls++) {\n",
    catcher: { test: restarts, title: longBoot },
  },
  {
    id: "the wait for the new daemon ignores a replacement supervisor",
    file: "apps/cli/src/daemon-up.ts",
    find: "      if (awaited?.token !== token) awaited = { token, launch: status.launch };\n",
    replace: "      awaited ??= { token, launch: status.launch };\n",
    catcher: { test: restarts, title: replaced },
  },
  {
    id: "the wait tells supervisors apart by their pid",
    file: "packages/protocol/src/supervisor-client.ts",
    find: "    return { token, body };\n",
    replace:
      "    return { token: String((yield* controlFile(home)).pid) as SupervisorToken, body };\n",
    catcher: { test: restarts, title: replaced },
  },
  {
    id: "restart forgets which supervisor took it",
    file: "packages/protocol/src/supervisor-client.ts",
    find: "({ launch }) => ({ token, launch })",
    replace: '({ launch }) => ({ token: "" as SupervisorToken, launch })',
    catcher: { test: restarts, title: notStarted },
  },
  {
    id: "restart waits for the current launch instead of the one its request started",
    file: "apps/cli/src/restart-command.ts",
    find: "launchUp(dir, restarting.success)",
    replace: "launchUp(dir)",
    catcher: { test: restarts, title: notStarted },
  },
  {
    id: "start waits for the daemon without waiting for the login item's supervisor to answer",
    file: "apps/cli/src/start-command.ts",
    find: '    if (first.answer._tag === "Failure")\n',
    replace: '    if (first.answer._tag === "Failure" && false)\n',
    catcher: { test: loginItem, title: silentLoginItem },
  },
  {
    id: "Ctrl-C does not end the wait for the new daemon",
    file: "apps/cli/src/daemon-up.ts",
    find: "      yield* Effect.sleep(poll);\n    }\n  });",
    replace: "      yield* Effect.sleep(poll);\n    }\n  }).pipe(Effect.uninterruptible);",
    catcher: { test: restarts, title: ctrlC },
  },
  {
    id: "restart lets through a pico.toml whose plugins key is not a table",
    file: "packages/host/src/api/pico-toml.ts",
    find: "  if (!isTable(plugins))\n",
    replace: "  if (false)\n",
    catcher: { test: restarts, title: notTable },
  },
  {
    id: "no supervisor's message leaves out the home",
    file: "packages/protocol/src/supervisor-client.ts",
    find: "return `no supervisor answers on ${this.home}: ${this.why}`;",
    replace: "return `no supervisor answers: ${this.why}`;",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "a supervisor that does not answer is a refusal",
    file: "apps/cli/src/daemon-up.ts",
    find: "export const unavailable = ({ message }: NoSupervisor) => new Unavailable({ message });",
    replace:
      "export const unavailable = ({ message }: NoSupervisor) => new CommandFailed({ message });",
    catcher: { test: statuses, title: stopping },
  },
  {
    id: "a supervisor's status that says up does not decode",
    file: "packages/protocol/src/supervisor-status.ts",
    find: '    state: Schema.Literal("up"),\n',
    replace: '    state: Schema.Literal("ready"),\n',
    catcher: { test: statuses, title: statusUp },
  },
];
