const calls = "apps/cli/src/call.test.ts";
const subscribes = "apps/cli/src/subscribe.test.ts";
const usage = "exits 2 on a usage error before it reads daemon.json";
const stdinCall =
  "reads the input as JSON from stdin when it is -, so a 1 MB input reaches the action whole";
const stdinStream = "reads the input as JSON from stdin when it is -";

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
];
