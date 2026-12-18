// Runs pico/tools on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop, and a test plugin acme/echo, and prints
// one tool call end to end: the input schema the model sees, the input the action gets, the
// tool-result entry the session stores, and the result text the model reads next.
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import { type CatalogEntry, Hooks, Kernel, KernelApi, Plugin } from "@usepico/kernel-api";
import type { ToolGroup } from "@usepico/tools/api";
import type { Entry } from "@usepico/transcript/api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/models/testing";
import { ask, dataDir, EchoApi, echoPlugin, runEnds, S1, until, withKernel } from "./tools.ts";

const echoGroup: ToolGroup = {
  group: "echo",
  description: "Echoes paths.",
  tools: [
    {
      tool: "echo",
      action: EchoApi.actions.echo.name,
      mode: "eager",
      context: ["cwd", "session"],
      text: "text",
    },
  ],
};

const CatalogApi = Plugin.api("demo/catalog", {});
const catalog: Array<CatalogEntry> = [];
const catalogPlugin = Plugin.define(CatalogApi, {
  requires: [KernelApi],
  setup: () =>
    Hooks.on(
      KernelApi.hooks.started,
      () =>
        Effect.map(Kernel.catalog, (entries) => {
          catalog.push(...entries);
        }),
      { stage: "extend" },
    ),
});

const json = (value: unknown) => Formatter.formatJson(value, { space: 2 });

const shown = ({ seq, kind, data }: Entry) => `  ${seq} ${kind} ${Formatter.formatJson(data)}`;

const main = Effect.gen(function* () {
  const echo = echoPlugin([echoGroup]);
  yield* Console.log(`acme/echo exposes ${json(echoGroup)}`);
  yield* Console.log(
    `session ${S1} is created with cwd /tmp/proj; the model calls echo { path: "a" }`,
  );
  const { result: entries, bodies } = yield* withKernel(
    yield* dataDir,
    [[called("toolu_1", "echo", { path: "a" })], [said("好")]],
    [echo.definition, catalogPlugin],
    Effect.andThen(ask("echo a", "/tmp/proj"), until(S1, runEnds(1))),
  );
  const echoEntry = catalog.find(({ name }) => name === EchoApi.actions.echo.name);
  yield* Console.log(
    `${EchoApi.actions.echo.name} takes, in the kernel's catalog:\n${json(echoEntry?.input)}`,
  );
  yield* Console.log(`1. the tools in the first model request:\n${json(toolSchemasIn(bodies[0]))}`);
  yield* Console.log(`2. the input ${EchoApi.actions.echo.name} received:\n${json(echo.inputs)}`);
  yield* Console.log("3. the tool-result entry the session stores:");
  yield* Console.log(
    entries
      .filter(({ kind }) => kind === "tool-result")
      .map(shown)
      .join("\n"),
  );
  yield* Console.log(
    `4. the result the next model request carries:\n${json(resultsIn(bodies[1]))}`,
  );
}).pipe(Effect.scoped);

await Effect.runPromise(main);
