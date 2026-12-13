// Runs pico/tools on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop, and a test plugin acme/todo, and prints
// what the session wrote and what the model endpoint received.
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import type { Entry } from "@pico/plugin-transcript/api";
import { called, said, systemIn, toolNamesIn } from "./fake-anthropic.ts";
import { ask, dataDir, runEnds, S1, todoGroup, todoPlugin, until, withKernel } from "./tools.ts";

const shown = ({ seq, kind, key, data }: Entry) => {
  const fields =
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? Object.fromEntries(
          Object.entries(data).map(([field, value]) => [
            field,
            field === "native" || field === "usage" ? "…" : value,
          ]),
        )
      : data;
  return `  ${seq} ${kind}${key === null ? "" : ` key=${key}`} ${Formatter.format(fields)}`;
};

const main = Effect.gen(function* () {
  const todo = todoPlugin();
  yield* Console.log(`acme/todo exposes ${Formatter.formatJson(todoGroup, { space: 2 })}`);
  yield* Console.log(`pico/loop/send { session: ${S1}, text: "加个待办：买墨盒" }`);
  const { result: entries, bodies } = yield* withKernel(
    yield* dataDir,
    [
      [called("toolu_1", "todo_add", { title: "买墨盒" })],
      [called("toolu_2", "tool_search", { query: "list todos" })],
      [called("toolu_3", "tool_run", { name: "todo_list", args: {} })],
      [said("加好了")],
    ],
    [todo.definition],
    Effect.andThen(ask("加个待办：买墨盒"), until(S1, runEnds(1))),
  );
  yield* Console.log("entries once the run ends:");
  yield* Console.log(entries.map(shown).join("\n"));
  yield* Console.log(`the fake model endpoint received ${bodies.length} requests`);
  for (const [label, body] of [
    ["first", bodies[0]],
    ["last", bodies.at(-1)],
  ] as const) {
    yield* Console.log(`${label} request tools: ${toolNamesIn(body).join(", ")}`);
    yield* Console.log(`${label} request system:\n${systemIn(body).join("\n---\n")}`);
  }
}).pipe(Effect.scoped);

await Effect.runPromise(main);
