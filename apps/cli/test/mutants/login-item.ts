const statuses = "apps/cli/src/daemon-status.test.ts";
const loginItem = "apps/cli/src/daemon-login-item.test.ts";
const statusUp = "shows the login item, the supervisor, and the daemon up";
const startStop = "start writes the plist and bootstraps it";
const kickstarted = "start kickstarts a loaded job";
const bounded = "start exits 69 when the daemon it finds up does not answer plugins_list";
const exitedAtOnce = "start unloads the login item and removes its plist";
const silentLoginItem = "when launchd runs a supervisor that does not answer";
const stopping = "exits 69 from status, restart and start while the supervisor stops";
const failedFallback = "restart says it starts the daemon before it does what start does";
const plistPath = "start writes a PATH that lists the directory holding bun once";
const resumedHolder = "start does not take the answer of a supervisor that launchd did not start";
const racedBootstrap = "start whose bootstrap launchd refuses because another start loaded the job";

export default [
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
    find: '    if (job._tag === "Loaded") return { job, lines: yield* alreadyLoaded(agent, job, changed) };\n',
    replace:
      '    if (job._tag === "Loaded" && false) return { job, lines: yield* alreadyLoaded(agent, job, changed) };\n',
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "start never kickstarts",
    file: "apps/cli/src/start-command.ts",
    find: "    if (pid === undefined) yield* kickstart(agent.service);\n",
    replace: "",
    catcher: { test: loginItem, title: kickstarted },
  },
  {
    id: "start ignores a supervisor that launchd did not start",
    file: "apps/cli/src/start-command.ts",
    find: '    if (first.answer._tag === "Success" && first.answer.success.supervisorPid !== runningPid(job))\n',
    replace: '    if (first.answer._tag === "Success" && false)\n',
    catcher: { test: loginItem, title: kickstarted },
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
  {
    id: "start leaves loaded a login item whose supervisor exited before it answered",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "    yield* bootout(agent.service);\n",
    replace: "",
    catcher: { test: loginItem, title: exitedAtOnce },
  },
  {
    id: "start keeps the plist of a login item it unloads",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "    yield* removedPlist(agent);\n",
    replace: "",
    catcher: { test: loginItem, title: exitedAtOnce },
  },
  {
    id: "start never notices that the login item's supervisor exited",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: '        if (ended(job, before)) return { _tag: "Ended" } as const;',
    replace: '        if (ended(job, before) && false) return { _tag: "Ended" } as const;',
    catcher: { test: loginItem, title: exitedAtOnce },
  },
  {
    id: "the unload leaves out what the supervisor wrote to launchd.log",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "    const output = yield* loggedSince(home, offset);\n",
    replace: "    const output: ReadonlyArray<string> = [];\n",
    catcher: { test: loginItem, title: exitedAtOnce },
  },
  {
    id: "a kickstarted run counts as ended once it runs",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "job.runs - (Option.isSome(job.pid) ? 1 : 0)",
    replace: "job.runs - 1",
    catcher: { test: loginItem, title: kickstarted },
  },
  {
    id: "the run that already runs counts as the next one",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "job.runs - (Option.isSome(job.pid) ? 1 : 0)",
    replace: "job.runs",
    catcher: { test: loginItem, title: silentLoginItem },
  },
  {
    id: "start's timeout says launchd started a supervisor it already ran",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "      pid === undefined\n        ? `no supervisor answered",
    replace: "      true\n        ? `no supervisor answered",
    catcher: { test: loginItem, title: silentLoginItem },
  },
  {
    id: "start shows launchd.log lines from before it began",
    file: "apps/cli/src/start-command.ts",
    find: "    const logOffset = yield* launchdLogSize(dir);\n",
    replace: "    const logOffset = 0;\n",
    catcher: { test: loginItem, title: exitedAtOnce },
  },
  {
    id: "start leaves out the warning that the plist changed",
    file: "apps/cli/src/start-command.ts",
    find: "            `warning: ${agent.file} changed on disk; run pico-agent daemon stop, then pico-agent daemon start, to load it`,\n",
    replace: "",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "launchd's run count is never read",
    file: "apps/cli/src/launchctl.ts",
    find: "      runs: runs === undefined ? 0 : Number(runs),",
    replace: "      runs: 0,",
    catcher: { test: loginItem, title: exitedAtOnce },
  },
  {
    id: "removing a plist that is not there fails",
    file: "apps/cli/src/launch-agent.ts",
    find: "    if (!(yield* fs.exists(agent.file))) return false;\n",
    replace: "",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "stop says no login item was loaded",
    file: "apps/cli/src/stop-command.ts",
    find: "nothing to stop: no login item is loaded for",
    replace: "nothing to stop: no login item was loaded for",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "start's wait for its supervisor begins after its first ask",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "    const deadline = (yield* Clock.currentTimeMillis) + answerWithin;\n    return { deadline, answer: yield* Effect.result(supervisorStatus(home)) };\n",
    replace:
      "    const answer = yield* Effect.result(supervisorStatus(home));\n    return { deadline: (yield* Clock.currentTimeMillis) + answerWithin, answer };\n",
    catcher: { test: loginItem, title: silentLoginItem },
  },
  {
    id: "start's last ask runs past its wait",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: "        duration: left,",
    replace: "        duration: left + 3000,",
    catcher: { test: loginItem, title: silentLoginItem },
  },
  {
    id: "start says what it did to the login item only once the daemon is up",
    file: "apps/cli/src/start-command.ts",
    find: '    yield* print(lines.join("\\n"));\n',
    replace: '    const notes = lines.join("\\n");\n',
    catcher: { test: loginItem, title: failedFallback },
  },
  {
    id: "the plist's PATH lists a directory twice",
    file: "apps/cli/src/launch-agent.ts",
    find: "    ...new Set([\n",
    replace: "    ...([\n",
    catcher: { test: loginItem, title: plistPath },
  },
  {
    id: "start takes the answer of a supervisor that launchd did not start",
    file: "apps/cli/src/login-item-supervisor.ts",
    find: 'if (status._tag === "Success" && status.success.supervisorPid === runningPid(job))',
    replace: 'if (status._tag === "Success")',
    catcher: { test: loginItem, title: resumedHolder },
  },
  {
    id: "start leaves its temporary plist behind",
    file: "apps/cli/src/start-command.ts",
    find: "    const temp = yield* fs.makeTempFileScoped({ directory: dir, prefix: `.${agent.label}.` });",
    replace:
      "    const temp = yield* fs.makeTempFile({ directory: dir, prefix: `.${agent.label}.` });",
    catcher: { test: loginItem, title: startStop },
  },
  {
    id: "start loads the login item while the supervisor stops",
    file: "apps/cli/src/start-command.ts",
    find: '    if (first.answer._tag === "Failure" && first.answer.failure.reason === "Stopping")\n',
    replace: "    if (false)\n",
    catcher: { test: statuses, title: stopping },
  },
  {
    id: "start warns of a changed plist only when the job runs",
    file: "apps/cli/src/start-command.ts",
    find: "      ...(changed\n",
    replace: "      ...(changed && pid !== undefined\n",
    catcher: { test: loginItem, title: kickstarted },
  },
  {
    id: "a refused bootstrap ends start though another start has loaded the job",
    file: "apps/cli/src/start-command.ts",
    find: '    if (now._tag === "NotLoaded") return yield* booted.failure;\n',
    replace: '    if (now._tag === "NotLoaded" || true) return yield* booted.failure;\n',
    catcher: { test: loginItem, title: racedBootstrap },
  },
  {
    id: "start waits on the job as it read it before launchd refused its bootstrap",
    file: "apps/cli/src/start-command.ts",
    find: "    return { job: now, lines: yield* alreadyLoaded(agent, now, false) };\n",
    replace: "    return { job, lines: yield* alreadyLoaded(agent, now, false) };\n",
    catcher: { test: loginItem, title: racedBootstrap },
  },
  {
    id: "a start that another start beat to loading the job warns that its plist changed",
    file: "apps/cli/src/start-command.ts",
    find: "    return { job: now, lines: yield* alreadyLoaded(agent, now, false) };\n",
    replace: "    return { job: now, lines: yield* alreadyLoaded(agent, now, changed) };\n",
    catcher: { test: loginItem, title: racedBootstrap },
  },
];
