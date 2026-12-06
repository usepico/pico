const calls = "apps/cli/src/call.test.ts";
const subscribes = "apps/cli/src/subscribe.test.ts";
const usage = "exits 2 on a usage error before it reads daemon.json";
const stdinCall =
  "reads the input as JSON from stdin when it is -, so a 1 MB input reaches the action whole";
const stdinStream = "reads the input as JSON from stdin when it is -";
const tooLarge = "reads at most 16 MiB of stdin and exits 2 before it reads daemon.json";
const exactFit = "sends a request that needs exactly 16 MiB";

export default [
  {
    id: "- is an input like any other",
    file: "apps/cli/src/call-command.ts",
    find: '  if (text !== "-") return yield* parsedFrom("the input", text);\n',
    replace: '  return yield* parsedFrom("the input", text);\n',
    catcher: { test: calls, title: stdinCall },
  },
  {
    id: "a call without input reads stdin",
    file: "apps/cli/src/call-command.ts",
    find: '() => "{}"',
    replace: '() => "-"',
    catcher: { test: calls, title: stdinCall },
  },
  {
    id: "an empty stdin reads as not JSON",
    file: "apps/cli/src/call-command.ts",
    find: '  if (stdin.trim() === "")\n',
    replace: "  if (false)\n",
    catcher: { test: calls, title: usage },
  },
  {
    id: "stdin that is not JSON is called the input",
    file: "apps/cli/src/call-command.ts",
    find: 'parsedFrom("stdin", stdin)',
    replace: 'parsedFrom("the input", stdin)',
    catcher: { test: calls, title: usage },
  },
  {
    id: "stdin takes bytes that are not UTF-8",
    file: "apps/cli/src/stdin.ts",
    find: 'new TextDecoder("utf-8", { fatal: true })',
    replace: 'new TextDecoder("utf-8")',
    catcher: { test: calls, title: usage },
  },
  {
    id: "a subscription takes - as its input",
    file: "apps/cli/src/subscribe-command.ts",
    find: "input: yield* parsedInput(input)",
    replace: 'input: yield* parsedInput(input.pipe(Option.filter((text) => text !== "-")))',
    also: [
      {
        find: 'import * as Effect from "effect/Effect";',
        replace:
          'import * as Effect from "effect/Effect";\nimport * as Option from "effect/Option";',
      },
    ],
    catcher: { test: subscribes, title: stdinStream },
  },
  {
    id: "a stdin that cannot be read is a defect",
    file: "apps/cli/src/stdin.ts",
    find: "    Effect.catchDefect((defect) =>\n      isSystemError(defect) ? Effect.fail(unreadable(defect)) : Effect.die(defect),\n    ),\n",
    replace: "",
    catcher: { test: calls, title: usage },
  },
  {
    id: "every defect in the stdin stream is a usage error",
    file: "apps/cli/src/stdin.ts",
    find: "isSystemError(defect) ? Effect.fail(unreadable(defect)) : Effect.die(defect)",
    replace: "Effect.fail(unreadable(defect))",
    catcher: {
      test: calls,
      title:
        "exits 70 with the fault, not 2, when reading stdin fails without an error the system reports",
    },
  },
  {
    id: "stdin is read to its end, however long it is",
    file: "apps/cli/src/stdin.ts",
    find: "    Stream.takeUntil((chunk) => (read += chunk.length) > maxRequestBytes),\n",
    replace: "",
    catcher: { test: calls, title: tooLarge },
  },
  {
    id: "stdin over 16 MiB is parsed like any other",
    file: "apps/cli/src/stdin.ts",
    find: "  if (bytes.length > maxRequestBytes)\n",
    replace: "  if (false)\n",
    catcher: { test: calls, title: tooLarge },
  },
  {
    id: "a call goes out whatever its request needs",
    file: "apps/cli/src/call-command.ts",
    find: "  yield* fittedCall(payload);\n",
    replace: "",
    catcher: { test: calls, title: tooLarge },
  },
  {
    id: "a subscription goes out whatever its request needs",
    file: "apps/cli/src/subscribe-command.ts",
    find: "    const payload = yield* fittedSubscribe({",
    replace: "    const payload = yield* Effect.succeed({",
    catcher: { test: calls, title: tooLarge },
  },
  {
    id: "a request's size leaves out what effect/rpc wraps around the payload",
    file: "apps/cli/src/request-size.ts",
    find: "export const envelopeBytes = 256;",
    replace: "export const envelopeBytes = 0;",
    catcher: { test: calls, title: exactFit },
  },
  {
    id: "a request's size counts UTF-16 code units, not UTF-8 bytes",
    file: "apps/cli/src/request-size.ts",
    find: "utf8.encode(yield* Effect.orDie(encoded(payload))).length",
    replace: "(yield* Effect.orDie(encoded(payload))).length",
    catcher: { test: calls, title: exactFit },
  },
  {
    id: "the help leaves out how much input a request takes",
    file: "apps/cli/src/call-command.ts",
    find: "; the request with it must fit in ${limitText}`",
    replace: "`",
    catcher: { test: calls, title: tooLarge },
  },
  {
    id: "the help's exit codes leave out a request too large to send",
    file: "apps/cli/src/exit-code.ts",
    find: ", input that is not JSON, or a request too large to send; nothing sent",
    replace: ", or input that is not JSON; nothing sent",
    catcher: { test: calls, title: tooLarge },
  },
];
