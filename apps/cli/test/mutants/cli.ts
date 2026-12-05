const calls = "apps/cli/src/call.test.ts";
const subscribes = "apps/cli/src/subscribe.test.ts";
const losses = "apps/cli/src/daemon-loss.test.ts";
const absent = "apps/cli/src/not-running.test.ts";
const info = "apps/cli/src/daemon-info.test.ts";
const plugins = "apps/cli/src/plugins.test.ts";
const smoke = "apps/cli/src/smoke.test.ts";
const success = "prints a Success output as 2-space JSON and exits 0";
const failure = "prints a Failure as <code>: <message> on stderr and exits 1";
const payload = "sends --session and --timeout in the payload";
const usage = "exits 2 on a usage error before it reads daemon.json";
const help = "lists each exit code in its help";
const ended = "prints each item as one line of compact JSON in order";
const ctrlC = "on Ctrl-C ends the subscription";
const head = "exits 141 without a word when stdout closes";
const killed = "exits 69 within 2 s from a call and a subscription when the daemon is killed";
const notRunning = "exits 69 with not running when there is no daemon.json";
const mismatch = "exits 69 naming both protocol versions";
const defect = "exits 70 and prints the defect";
const token = "only --json adds the token";
const homes = "finds the daemon through --home, else PICO_HOME, else ~/.pico-next";
const status = "status lists each plugin on or off";
const offReason = "status shows why a plugin is off";
const offElsewhere = "status shows a builtin plugin and one whose setup timed out";
const graph = "apps/cli/src/module-graph.test.ts";
const noCore = "loads @pico/host/api and @pico/protocol, and no module of @pico/core";
const rendered = "apps/cli/src/plugins-text.ts";
const run = "starts a run with a fake model";
const stdoutFailed = "exits 70 and names the error when stdout fails other than by closing";
const conflicted = "enable and disable exit 1 with conflict: on stderr";
const quietHead = "exits 141 without a word within 2 s when stdout's reader leaves a quiet stream";
const readerStays = "keeps a quiet stream open while stdout's reader stays";
const fileOrNull = "keeps a quiet stream open while stdout is a regular file or /dev/null";

export default [
  {
    id: "main.ts runs nothing",
    file: "apps/cli/src/main.ts",
    find: "BunRuntime.runMain(picoAgent, { disableErrorReporting: true, teardown });",
    replace: "void [BunRuntime, picoAgent, teardown];",
    catcher: { test: calls, title: success },
  },
  {
    id: "pico-agent keeps effect/cli's built-in flags",
    file: "apps/cli/src/pico-agent.ts",
    find: "CliConfig.layer({ builtIns: [GlobalFlag.Help] })",
    replace: "CliConfig.layer({})",
    catcher: { test: calls, title: usage },
  },
  {
    id: "a usage error prints the whole help on stdout",
    file: "apps/cli/src/pico-agent.ts",
    find: ", helpPresenter).pipe(",
    replace: ").pipe(",
    catcher: { test: calls, title: usage },
  },
  {
    id: "a usage error goes to stdout",
    file: "apps/cli/src/help.ts",
    find: "        return Console.error(\n",
    replace: "        return Console.log(\n",
    catcher: { test: calls, title: usage },
  },
  {
    id: "the program's help leaves out the exit codes",
    file: "apps/cli/src/help.ts",
    find: '(event.commandPath.length === 1 ? `\\n${exitCodeSection}` : "")',
    replace: '""',
    catcher: { test: calls, title: help },
  },
  {
    id: "the help leaves out exit code 69",
    file: "apps/cli/src/exit-code.ts",
    find: '  [69, "no daemon answered',
    replace: '  // [69, "no daemon answered',
    catcher: { test: calls, title: help },
  },
  {
    id: "a refusal exits 70",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof Refused) return 1;\n",
    replace: "",
    catcher: { test: calls, title: failure },
  },
  {
    id: "input that is not JSON exits 70",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof UsageError) return 2;\n",
    replace: "",
    catcher: { test: calls, title: usage },
  },
  {
    id: "a parse error exits 0 like a help request",
    file: "apps/cli/src/exit-code.ts",
    find: "failure.errors.length > 0 ? 2 : 0",
    replace: "0",
    catcher: { test: calls, title: usage },
  },
  {
    id: "an absent daemon exits 1",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof Unavailable) return 69;\n",
    replace: "  if (failure instanceof Unavailable) return 1;\n",
    catcher: { test: absent, title: notRunning },
  },
  {
    id: "a closed stdout exits 70",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof StdoutClosed) return 141;\n",
    replace: "",
    catcher: { test: subscribes, title: head },
  },
  {
    id: "Ctrl-C exits 0",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (Cause.hasInterruptsOnly(cause)) return 130;\n",
    replace: "  if (Cause.hasInterruptsOnly(cause)) return 0;\n",
    catcher: { test: subscribes, title: ctrlC },
  },
  {
    id: "a defect exits 1",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (Cause.hasDies(cause)) return 70;\n",
    replace: "  if (Cause.hasDies(cause)) return 1;\n",
    catcher: { test: absent, title: defect },
  },
  {
    id: "Ctrl-C prints its interrupt",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (Cause.hasInterruptsOnly(cause)) return Effect.void;\n",
    replace: "",
    catcher: { test: subscribes, title: ctrlC },
  },
  {
    id: "a refusal prints with the program's name",
    file: "apps/cli/src/exit-code.ts",
    find: "Console.error(`${failure.code}: ${failure.message}`)",
    replace: "Console.error(`pico-agent: ${failure.code}: ${failure.message}`)",
    catcher: { test: calls, title: failure },
  },
  {
    id: "a closed stdout prints its error",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof StdoutClosed) return Effect.void;\n",
    replace: "",
    catcher: { test: subscribes, title: head },
  },
  {
    id: "--home is not a flag",
    file: "apps/cli/src/home.ts",
    find: '  flag: Flag.String("home").pipe(',
    replace: '  flag: Flag.String("dir").pipe(',
    catcher: { test: calls, title: success },
  },
  {
    id: "pico-agent ignores --home",
    file: "apps/cli/src/home.ts",
    find: "  return yield* resolveHome(yield* HomeFlag);",
    replace:
      '  return yield* resolveHome((yield* HomeFlag).pipe(() => ({ _tag: "None" }) as never));',
    catcher: { test: info, title: homes },
  },
  {
    id: "a missing daemon.json does not say the daemon is not running",
    file: "apps/cli/src/daemon-connection.ts",
    find: "              ? `the daemon is not running: ${error.message}`",
    replace: "              ? `cannot read the daemon.json of ${dir}: ${error.message}`",
    catcher: { test: absent, title: notRunning },
  },
  {
    id: "a refused connection exits 70",
    file: "apps/cli/src/daemon-connection.ts",
    find: '    Effect.catchTag("NotRunning", (error) =>\n      Effect.fail(new Unavailable({ message: `the daemon is not running: ${error.message}` })),\n    ),\n',
    replace: "",
    catcher: { test: absent, title: notRunning },
  },
  {
    id: "a protocol mismatch exits 70",
    file: "apps/cli/src/daemon-connection.ts",
    find: '    Effect.catchTag("ProtocolMismatch", (mismatch) =>\n      Effect.fail(new Unavailable({ message: mismatchText(mismatch) })),\n    ),\n',
    replace: "",
    catcher: { test: absent, title: mismatch },
  },
  {
    id: "a protocol mismatch names only the daemon's version",
    file: "apps/cli/src/daemon-connection.ts",
    find: ", and this pico-agent speaks version ${mismatch.client}",
    replace: "",
    catcher: { test: absent, title: mismatch },
  },
  {
    id: "a lost connection exits 70",
    file: "apps/cli/src/daemon-connection.ts",
    find: '    error.reason._tag === "RpcClientDefect"',
    replace: "    true",
    catcher: { test: losses, title: killed },
  },
  {
    id: "a lost call does not say its result is unknown",
    file: "apps/cli/src/call-command.ts",
    find: 'lostConnection("; the call may or may not have taken effect")',
    replace: 'lostConnection("")',
    catcher: { test: losses, title: killed },
  },
  {
    id: "--session accepts any string",
    file: "apps/cli/src/call-command.ts",
    find: "  Flag.withSchema(Call.payloadSchema.fields.session),\n",
    replace: "  Flag.withSchema(Schema.String as typeof Call.payloadSchema.fields.session),\n",
    also: [
      {
        find: 'import * as Option from "effect/Option";',
        replace:
          'import * as Option from "effect/Option";\nimport * as Schema from "effect/Schema";',
      },
    ],
    catcher: { test: calls, title: usage },
  },
  {
    id: "--timeout accepts zero",
    file: "apps/cli/src/call-command.ts",
    find: "  Flag.withSchema(Call.payloadSchema.fields.timeout),\n",
    replace: "  Flag.map((millis) => Duration.millis(millis)),\n",
    also: [
      {
        find: 'import * as Option from "effect/Option";',
        replace:
          'import * as Option from "effect/Option";\nimport * as Duration from "effect/Duration";',
      },
    ],
    catcher: { test: calls, title: usage },
  },
  {
    id: "input that is not JSON is a defect",
    file: "apps/cli/src/call-command.ts",
    find: "    Effect.mapError(\n      (error) => new UsageError({ message: `the input is not JSON: ${error.message}` }),\n    ),\n",
    replace: "    Effect.orDie,\n",
    catcher: { test: calls, title: usage },
  },
  {
    id: "the input defaults to null",
    file: "apps/cli/src/call-command.ts",
    find: '() => "{}"',
    replace: '() => "null"',
    catcher: { test: calls, title: success },
  },
  {
    id: "--session never reaches the call's payload",
    file: "apps/cli/src/call-command.ts",
    find: "      ...sessionOf(session),\n",
    replace: "",
    catcher: { test: calls, title: payload },
  },
  {
    id: "--timeout never reaches the call's payload",
    file: "apps/cli/src/call-command.ts",
    find: "      ...Option.match(timeout, { onNone: () => ({}), onSome: (millis) => ({ timeout: millis }) }),\n",
    replace: "",
    catcher: { test: calls, title: payload },
  },
  {
    id: "a Failure outcome prints like a Success",
    file: "apps/cli/src/call-command.ts",
    find: '  if (outcome._tag === "Failure")\n    return yield* new Refused({ code: outcome.code, message: outcome.message });\n  return outcome.output;',
    replace: "  return outcome;",
    catcher: { test: calls, title: failure },
  },
  {
    id: "a call prints compact JSON",
    file: "apps/cli/src/json-text.ts",
    find: "Schema.fromJsonString(Schema.Json, { space: 2 })",
    replace: "Schema.fromJsonString(Schema.Json)",
    catcher: { test: calls, title: success },
  },
  {
    id: "a subscription prints pretty JSON over several lines",
    file: "apps/cli/src/subscribe-command.ts",
    find: "        Stream.mapEffect(compactJson),\n",
    replace: "        Stream.mapEffect(prettyJson),\n",
    also: [
      {
        find: 'import { compactJson } from "./json-text.ts";',
        replace: 'import { compactJson, prettyJson } from "./json-text.ts";',
      },
    ],
    catcher: { test: smoke, title: run },
  },
  {
    id: "--session never reaches the subscription's payload",
    file: "apps/cli/src/subscribe-command.ts",
    find: ", ...sessionOf(session) };",
    replace: " };",
    catcher: { test: smoke, title: run },
  },
  {
    id: "a failed stream exits 70",
    file: "apps/cli/src/subscribe-command.ts",
    find: "          ActionFailed: (failed) =>",
    replace: "          ActionFailedNot: (failed) =>",
    catcher: { test: subscribes, title: ended },
  },
  {
    id: "a stream the daemon interrupts exits 130 without a word",
    file: "apps/cli/src/subscribe-command.ts",
    find: "        Stream.catchCauseIf(Cause.hasInterruptsOnly, () =>\n",
    replace: "        Stream.catchCauseIf(() => false, () =>\n",
    catcher: { test: subscribes, title: ended },
  },
  {
    id: "a failed stream's code keeps its case",
    file: "apps/cli/src/subscribe-command.ts",
    find: "code: failed.reason._tag.toLowerCase()",
    replace: "code: failed.reason._tag",
    catcher: { test: subscribes, title: ended },
  },
  {
    id: "a lost subscription exits 70",
    file: "apps/cli/src/subscribe-command.ts",
    find: '          RpcClientError: (error) => Stream.fromEffect(lostConnection("")(error)),\n',
    replace: "",
    catcher: { test: losses, title: killed },
  },
  {
    id: "a closed stdout passes its error through",
    file: "apps/cli/src/stdout.ts",
    find: "      Sink.mapError(stdio.stdout(), stdoutError),\n",
    replace: "      stdio.stdout(),\n",
    catcher: { test: calls, title: stdoutFailed },
  },
  {
    id: "a printed line has no newline",
    file: "apps/cli/src/stdout.ts",
    find: "Stream.map(lines, (line) => `${line}\\n`)",
    replace: "lines",
    catcher: { test: calls, title: success },
  },
  {
    id: "plugins status --json prints text",
    file: "apps/cli/src/plugins-command.ts",
    find: "json ? yield* prettyJson(output) : pluginsText(yield* Effect.orDie(decodedList(output)))",
    replace: "pluginsText(yield* Effect.orDie(decodedList(output)))",
    catcher: { test: plugins, title: status },
  },
  {
    id: "plugins disable enables",
    file: "apps/cli/src/plugins-command.ts",
    find: "answered({ action: Plugins.actions[verb].name, input: { plugin } })",
    replace: "answered({ action: Plugins.actions.enable.name, input: { plugin } })",
    catcher: { test: plugins, title: status },
  },
  {
    id: "plugins enable --json prints text",
    file: "apps/cli/src/plugins-command.ts",
    find: "      if (json) yield* print(yield* prettyJson(output));\n",
    replace: "",
    catcher: { test: plugins, title: status },
  },
  {
    id: "an off plugin's reason is left out",
    file: "apps/cli/src/plugins-text.ts",
    find: "on ? [line] : [line, `  ${reasonText(row.status.reason)}`]",
    replace: "[line]",
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "a plugin disabled in pico.toml reads as off by default",
    file: "apps/cli/src/plugins-text.ts",
    find: '  Config: "disabled in pico.toml",',
    replace: '  Config: "off by default",',
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "plugins status leaves out the boot warnings",
    file: "apps/cli/src/plugins-text.ts",
    find: "    ...list.warnings.map((warning) => `warning: ${warningText(warning)}`),\n",
    replace: "",
    catcher: { test: plugins, title: status },
  },
  {
    id: "a pending restart reads as none",
    file: "apps/cli/src/plugins-text.ts",
    find: '${list.restartPending ? "yes, pico.toml changed since the daemon started" : "no"}',
    replace: "no",
    catcher: { test: plugins, title: status },
  },
  {
    id: "daemon info --json leaves out the token",
    file: "apps/cli/src/daemon-command.ts",
    find: "prettyJson({ ...info, token: file.token })",
    replace: "prettyJson(info)",
    catcher: { test: info, title: token },
  },
  {
    id: "daemon info prints the token in its text",
    file: "apps/cli/src/daemon-command.ts",
    find: "            `protocol version: ${info.protocolVersion}`,\n",
    replace:
      "            `protocol version: ${info.protocolVersion}`,\n            `token: ${file.token}`,\n",
    catcher: { test: info, title: token },
  },
  {
    id: "daemon info exits 70 on a protocol mismatch",
    file: "apps/cli/src/daemon-command.ts",
    find: 'Effect.catchTag("ProtocolMismatch", Effect.succeedSome)',
    replace: 'Effect.catchTag("NotAMismatch" as "ProtocolMismatch", Effect.succeedSome)',
    catcher: { test: absent, title: mismatch },
  },
  {
    id: "daemon info prints this pico-agent's version on a mismatch",
    file: "apps/cli/src/daemon-command.ts",
    find: "onSome: ({ daemon }) => daemon,",
    replace: "onSome: ({ client }) => client,",
    catcher: { test: absent, title: mismatch },
  },
  {
    id: "help ignores a failed stdout",
    file: "apps/cli/src/help.ts",
    find: ").pipe(Effect.provideService(Stdio.Stdio, stdio), Effect.orDie);",
    replace: ").pipe(Effect.provideService(Stdio.Stdio, stdio), Effect.ignore);",
    catcher: { test: calls, title: stdoutFailed },
  },
  {
    id: "help on a closed stdout exits 70",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof StdoutClosed) return 141;\n  if (Cause.hasDies(cause)) return 70;\n",
    replace:
      "  if (Cause.hasDies(cause)) return 70;\n  if (failure instanceof StdoutClosed) return 141;\n",
    catcher: { test: calls, title: stdoutFailed },
  },
  {
    id: "every stdout error exits 141 without a word",
    file: "apps/cli/src/stdout.ts",
    find: "isBrokenPipe(error.reason.cause)",
    replace: "true",
    catcher: { test: calls, title: stdoutFailed },
  },
  {
    id: "a closed stdout exits 70 with a message",
    file: "apps/cli/src/stdout.ts",
    find: "isBrokenPipe(error.reason.cause)",
    replace: "false",
    catcher: { test: calls, title: stdoutFailed },
  },
  {
    id: "a failed stdout says nothing",
    file: "apps/cli/src/exit-code.ts",
    find: "  if (failure instanceof StdoutFailed)\n    return Console.error(`pico-agent: cannot write to stdout: ${failure.message}`);\n",
    replace: "",
    catcher: { test: calls, title: stdoutFailed },
  },
  {
    id: "daemon info warns of a mismatch before stdout takes its answer",
    file: "apps/cli/src/daemon-command.ts",
    find: "    if (Option.isSome(mismatch))\n      yield* Console.error(`pico-agent: ${mismatchText(mismatch.value)}`);\n",
    replace: "",
    also: [
      {
        find: "    yield* print(\n",
        replace:
          "    if (Option.isSome(mismatch))\n      yield* Console.error(`pico-agent: ${mismatchText(mismatch.value)}`);\n    yield* print(\n",
      },
    ],
    catcher: { test: absent, title: mismatch },
  },
  {
    id: "a conflict exits 0 as if it wrote",
    file: "apps/cli/src/plugins-command.ts",
    find: '      if (written._tag === "Conflict") return yield* conflict;\n',
    replace: "",
    catcher: { test: plugins, title: conflicted },
  },
  {
    id: "a subscription never watches stdout",
    file: "apps/cli/src/subscribe-command.ts",
    find: "    ).pipe(Effect.raceFirst(stdoutGone));\n",
    replace: "    );\n",
    catcher: { test: subscribes, title: quietHead },
  },
  {
    id: "stdout is never polled",
    file: "apps/cli/src/stdout-gone.ts",
    find: "  if (libc === undefined) return Effect.never;\n",
    replace: "  return Effect.never;\n",
    catcher: { test: subscribes, title: quietHead },
  },
  {
    id: "the poll asks for no events",
    file: "apps/cli/src/stdout-gone.ts",
    find: "    shorts[2] = POLLRDBAND;\n",
    replace: "    shorts[2] = 0;\n",
    catcher: { test: subscribes, title: quietHead },
  },
  {
    id: "POLLHUP does not mean the reader left",
    file: "apps/cli/src/stdout-gone.ts",
    find: "(revents & (POLLERR | POLLHUP)) !== 0",
    replace: "(revents & POLLERR) !== 0",
    catcher: { test: subscribes, title: quietHead },
  },
  {
    id: "a reader that left exits 70 with a message",
    file: "apps/cli/src/stdout-gone.ts",
    find: "Effect.andThen(Effect.fail(new StdoutClosed()))",
    replace: 'Effect.andThen(Effect.die(new Error("the reader left")))',
    catcher: { test: subscribes, title: quietHead },
  },
  {
    id: "every poll means the reader left",
    file: "apps/cli/src/stdout-gone.ts",
    find: "until: (revents) => (revents & (POLLERR | POLLHUP)) !== 0,",
    replace: "until: () => true,",
    catcher: { test: subscribes, title: readerStays },
  },
  {
    id: "any revents bit means the reader left",
    file: "apps/cli/src/stdout-gone.ts",
    find: "(revents & (POLLERR | POLLHUP)) !== 0",
    replace: "revents !== 0",
    catcher: { test: subscribes, title: fileOrNull },
  },
  {
    id: "POLLNVAL means the reader left",
    file: "apps/cli/src/stdout-gone.ts",
    find: "(revents & (POLLERR | POLLHUP)) !== 0",
    replace: "(revents & (POLLERR | POLLHUP | 0x20)) !== 0",
    catcher: { test: subscribes, title: fileOrNull },
  },
  {
    id: "pico-agent loads @pico/host and with it @pico/core",
    file: "apps/cli/src/main.ts",
    find: 'import { teardown } from "./exit-code.ts";',
    replace: 'import "@pico/host";\nimport { teardown } from "./exit-code.ts";',
    catcher: { test: graph, title: noCore },
  },
  {
    id: "plugins status has no text for a setup that timed out",
    file: rendered,
    find: '    case "SetupTimedOut":\n      return `its setup took longer than ${Duration.toMillis(reason.after)} ms`;\n',
    replace: "",
    catcher: { typecheck: rendered, line: "const reasonText = (reason: OffReason): string => {" },
  },
  {
    id: "plugins status has no text for a builtin plugin",
    file: rendered,
    find: '    case "Builtin":\n      return "builtin";\n',
    replace: "",
    catcher: { typecheck: rendered, line: "const sourceText = (row: PluginReport): string => {" },
  },
  {
    id: "plugins status has no text for an ignored table",
    file: rendered,
    find: "    case \"IgnoredTable\":\n      return `pico.toml's table for ${warning.id} is ignored, because the host keeps it on`;\n",
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const warningText = (warning: BootWarning): string => {",
    },
  },
  {
    id: "plugins status has no text for a plugin off by default",
    file: rendered,
    find: '  Default: "off by default",\n',
    replace: "",
    catcher: {
      typecheck: rendered,
      line: "const disabledText: Readonly<Record<DisabledBy, string>> = {",
    },
  },
  {
    id: "a setup that timed out shows its seconds",
    file: rendered,
    find: "${Duration.toMillis(reason.after)} ms",
    replace: "${Duration.toSeconds(reason.after)} ms",
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "a builtin plugin shows as a directory",
    file: rendered,
    find: '      return "builtin";',
    replace: '      return "";',
    catcher: { test: plugins, title: offElsewhere },
  },
  {
    id: "a plugin whose setup failed reads as broken",
    file: rendered,
    find: "      return `setup failed: ${reason.message}`;",
    replace: "      return `broken: ${reason.message}`;",
    catcher: { test: plugins, title: offReason },
  },
  {
    id: "a plugin off by default reads as disabled in pico.toml",
    file: rendered,
    find: '  Default: "off by default",',
    replace: '  Default: "disabled in pico.toml",',
    catcher: { test: plugins, title: offReason },
  },
];
