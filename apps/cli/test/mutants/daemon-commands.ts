const restarts = "apps/cli/src/daemon-restart.test.ts";
const statuses = "apps/cli/src/daemon-status.test.ts";
const loginItem = "apps/cli/src/daemon-login-item.test.ts";
const badToml = "refuses a pico.toml that does not parse";
const offAtBoot = "waits until the new daemon is up";
const notStarted = "exits 1 with what status shows";
const superseded = "ends both restarts";
const statusUp = "shows the login item, the supervisor, and the daemon up";
const crashLoop = "shows a daemon backing off in a crash loop";
const configStop = "shows a daemon stopped on exit 78";
const noSupervisor = "exits 69 from status and restart";
const startStop = "start writes the plist and bootstraps it";
const kickstarted = "start kickstarts a loaded job";
const restartStarts = "restart does what start does";
const fallbackRefuses = "restart with no supervisor and no loaded login item refuses";
const bounded = "start exits 69 when the daemon it finds up does not answer plugins_list";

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
    file: "apps/cli/src/pico-toml-check.ts",
    find: '(error) => error.reason._tag === "NotFound",',
    replace: "() => false,",
    catcher: { test: restarts, title: superseded },
  },
  {
    id: "restart prints the daemon before it is up",
    file: "apps/cli/src/daemon-up.ts",
    find: '      if (status.state === "up" && status.launch >= launch) return status;\n',
    replace: "      return status as never;\n",
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "restart waits out its bound for a launch that failed",
    file: "apps/cli/src/daemon-up.ts",
    find: "      if (failedLaunch(status, launch))\n",
    replace: "      if (failedLaunch(status, launch) && false)\n",
    catcher: { test: restarts, title: notStarted },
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
    find: "    row.status.reason === undefined\n      ? []",
    replace: "    true\n      ? []",
    catcher: { test: restarts, title: offAtBoot },
  },
  {
    id: "an up daemon's status leaves out its url",
    file: "apps/cli/src/supervisor-status.ts",
    find: "up, pid ${status.pid}, ${status.url}, up for",
    replace: "up, pid ${status.pid}, up for",
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "a daemon backing off reads as starting",
    file: "apps/cli/src/supervisor-status.ts",
    find: '    case "backoff":\n      return `backing off',
    replace: '    case "backoff":\n      return `starting; backing off',
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "a stopped daemon reads as backing off",
    file: "apps/cli/src/supervisor-status.ts",
    find: '      return "stopped on a config error; fix it, then run pico-agent daemon restart";',
    replace: '      return "backing off after a failure";',
    catcher: { test: statuses, title: configStop },
  },
  {
    id: "a crash loop never shows",
    file: "apps/cli/src/supervisor-status.ts",
    find: '${status.crashLoop ? ", a crash loop" : ""}',
    replace: "",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "the last failure leaves out its stderr",
    file: "apps/cli/src/supervisor-status.ts",
    find: "    ...failure.stderr\n",
    replace: "    ...[]\n",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "the last failure shows while the daemon is up",
    file: "apps/cli/src/supervisor-status.ts",
    find: 'if (failure === null || status.state === "up") return [];',
    replace: "if (failure === null) return [];",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "seconds read as minutes",
    file: "apps/cli/src/supervisor-status.ts",
    find: "  if (seconds < 60) return `${seconds}s`;\n",
    replace: "  if (seconds < 60) return `${seconds} min`;\n",
    catcher: { test: statuses, title: crashLoop },
  },
  {
    id: "the supervisor never gets the token",
    file: "apps/cli/src/supervisor-client.ts",
    find: "      HttpClientRequest.bearerToken(token),\n",
    replace: "      HttpClientRequest.bearerToken(`${token}x`),\n",
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "a missing control.json reads as one that cannot be read",
    file: "apps/cli/src/supervisor-client.ts",
    find: 'error.reason._tag === "NotFound" ? `there is no ${file}` : `cannot read ${file}`',
    replace: "`cannot read ${file}`",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "a port that never answers is a defect",
    file: "apps/cli/src/supervisor-client.ts",
    find: '      orElse: () => Effect.fail(new NoAnswer({ why: "no answer within 3s" })),',
    replace: '      orElse: () => Effect.die(new Error("no answer within 3s")),',
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "status prints nothing when no supervisor answers",
    file: "apps/cli/src/status-command.ts",
    find: 'Effect.andThen(print(found.join("\\n")), Effect.fail(startHint(error)))',
    replace: "Effect.fail(startHint(error))",
    catcher: { test: statuses, title: noSupervisor },
  },
  {
    id: "status leaves out the login item",
    file: "apps/cli/src/status-command.ts",
    find: "    const found = [`home: ${dir}`, `login item: ${yield* loginItemText(dir)}`];\n",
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
    id: "the plist runs the debug supervisor",
    file: "apps/cli/src/launch-agent.ts",
    find: "target/release/pico-supervisor",
    replace: "target/debug/pico-supervisor",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "launchd kills the supervisor before its stop grace ends",
    file: "apps/cli/src/launch-agent.ts",
    find: "  <integer>20</integer>",
    replace: "  <integer>5</integer>",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "the label names the home as given, not its real path",
    file: "apps/cli/src/launch-agent.ts",
    find: "fs.realPath(home).pipe(Effect.orElseSucceed(() => home))",
    replace: "Effect.succeed(home)",
    catcher: { test: statuses, title: statusUp },
  },
  {
    id: "start and stop refuse macOS",
    file: "apps/cli/src/launch-agent.ts",
    find: '  process.platform === "darwin"\n',
    replace: '  process.platform === "linux"\n',
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "a loaded job never has a pid",
    file: "apps/cli/src/launchctl.ts",
    find: "const pidLine = /^\\s*pid = (\\d+)$/mu;",
    replace: "const pidLine = /^\\s*pid: (\\d+)$/mu;",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "a refused launchctl call succeeds",
    file: "apps/cli/src/launchctl.ts",
    find: "    code === 0\n      ? Effect.void",
    replace: "    true\n      ? Effect.void",
    catcher: { test: loginItem, title: kickstarted },
  },
  {
    id: "start rewrites an unchanged plist",
    file: "apps/cli/src/start-command.ts",
    find: "    if (Option.contains(current, agent.content)) return false;\n",
    replace: "",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "start bootstraps a job that is loaded",
    file: "apps/cli/src/start-command.ts",
    find: '    if (job._tag === "NotLoaded") {\n      yield* bootstrap',
    replace: '    if (job._tag === "NotLoaded" || true) {\n      yield* bootstrap',
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "start never kickstarts",
    file: "apps/cli/src/start-command.ts",
    find: "      yield* kickstart(agent.service);\n",
    replace: "",
    catcher: { test: loginItem, title: kickstarted },
  },
  {
    id: "start ignores a supervisor that launchd did not start",
    file: "apps/cli/src/start-command.ts",
    find: "    if (Option.isSome(answering) && answering.value.supervisorPid !== runningPid(job))\n",
    replace: "    if (Option.isSome(answering) && false)\n",
    catcher: { test: loginItem, title: kickstarted },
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
    find: '      "started the daemon the way start does: no supervisor answered and no login item was loaded",\n',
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
    find: '    if (process.platform !== "darwin") return yield* startHint(unanswered);\n',
    replace:
      '    if (process.platform !== "darwin" || !unanswered.message.includes(": there is no "))\n      return yield* startHint(unanswered);\n',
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
    id: "launchctl has no bound",
    file: "apps/cli/src/launchctl.ts",
    find: "      duration: answerWithin,",
    replace: "      duration: answerWithin * 100,",
    catcher: { test: loginItem, title: bounded },
  },
  {
    id: "a launchctl that does not finish is a refusal",
    file: "apps/cli/src/launchctl.ts",
    find: "          new Unavailable({\n            message: `launchd did not answer",
    replace: "          new CommandFailed({\n            message: `launchd did not answer",
    catcher: { test: loginItem, title: bounded },
  },
  {
    id: "stop keeps the plist",
    file: "apps/cli/src/stop-command.ts",
    find: "    yield* removedPlist(agent);\n    yield* print(",
    replace: "    yield* print(",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "stop returns before the supervisor exits",
    file: "apps/cli/src/stop-command.ts",
    find: "    if (Option.isSome(job.pid)) yield* exited(dir, agent, job.pid.value);\n",
    replace: "",
    catcher: { test: loginItem, title: startStop },
  },
];
