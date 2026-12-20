import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Decision, Hooks, KernelApi } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";
import { called, said, toolSchemasIn } from "@usepico/models/testing";
import {
  ask,
  cell,
  ProbeApi,
  probePlugin,
  replAliasPlugin,
  runEnds,
  S1,
  S2,
  tempDir,
  toolResults,
  until,
  withKernel,
} from "../test/repl.ts";

// A cell helper that answers the message a call rejects with, or "resolved".
const why = `const why = async (name, input) => {
  try {
    await tools.call(name, input);
    return "resolved";
  } catch (error) {
    return error instanceof Error ? error.message : "not an Error";
  }
};`;

const printed = (text: string): unknown => JSON.parse(text.split("\n")[0] ?? "null");

describe("tools in a cell", () => {
  it.live(
    "are what the model gets the repl tool for, with code, reset and timeout as its input, and tools.call answers a tool's action output as it is, with the session and its working directory, run under the repl's call, which the action-call hook sees under the model's tool call, and a call it blocks rejects in the cell",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const seen: Array<unknown> = [];
        const code = `${why}
console.log(JSON.stringify([await tools.call("probe_where", {}), await tools.call("probe_note", { text: "hello world" }), await why("probe_wait", { ms: 1 })]))`;
        const { result, bodies } = yield* withKernel(
          dir,
          [[called("call_1", "repl", { code })], [said("好")]],
          [probe.definition],
          Effect.andThen(ask(S1, dir, "在哪个目录"), until(S1, runEnds(1))),
          Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              Effect.sync(() => {
                if (!value.call.action.startsWith("acme/probe/")) return value;
                seen.push({
                  by: value.call.by,
                  chain: value.call.chain.map(({ action, by }) => ({ action, by })),
                });
                return value.call.action === ProbeApi.actions.wait.name
                  ? { call: value.call, decision: Decision.block("no waits in a cell") }
                  : value;
              }),
            { stage: "extend" },
          ),
        );
        const repl = toolSchemasIn(bodies[0]).find(({ name }) => name === "repl");
        expect(repl?.input).toMatchObject({
          type: "object",
          required: ["code"],
          properties: {
            code: { type: "string" },
            reset: { type: "boolean" },
            timeout: { type: "integer" },
          },
        });
        expect(Object.keys(Object(Object(repl?.input).properties))).toStrictEqual([
          "code",
          "reset",
          "timeout",
        ]);
        const [answer] = toolResults(result);
        expect(answer).toMatchObject({ failed: false, action: "pico/repl/run" });
        expect(printed(String(Object(answer).text))).toStrictEqual([
          { cwd: dir, session: S1 },
          { kept: "hello world" },
          "probe_wait denied: no waits in a cell",
        ]);
        const chain = [
          { action: "pico/repl/run", by: "pico/tools" },
          { action: "pico/tools/run", by: "pico/repl" },
        ];
        expect(seen).toStrictEqual([
          { by: "pico/tools", chain },
          { by: "pico/tools", chain },
          { by: "pico/tools", chain },
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "tools.search answers the matching tools of the cell's session, deferred ones included, as name, description and input schema, without repl, and tools.call runs as the cell's session",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const finds = (session: typeof S1, query: string, name: string) =>
          cell(
            session,
            dir,
            `(await tools.search("${query}")).some((found) => found.name === "${name}")`,
          );
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.all([
            cell(S1, dir, 'console.log(JSON.stringify(await tools.search("printer note")))'),
            finds(S1, "cell kernel", "repl"),
            finds(S2, "printer note", "probe_note"),
            cell(S2, dir, 'console.log(JSON.stringify(await tools.call("probe_where", {})))'),
          ]),
        );
        const [note, ...rest] = result;
        expect(Object(printed(note?.text ?? ""))[0]).toStrictEqual({
          name: "probe_note",
          description: "Keep a note about the printer.",
          input: {
            type: "object",
            properties: { text: { type: "string" } },
            required: ["text"],
            additionalProperties: false,
          },
        });
        expect(rest).toStrictEqual([
          { failed: false, text: "false\n[ok]" },
          { failed: false, text: "false\n[ok]" },
          { failed: false, text: `${JSON.stringify({ cwd: dir, session: S2 })}\n[ok]` },
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "reject tool_search, tool_run and repl with the way to do it in a cell, the repl tool of the cell's own session under the name it was renamed to as they do repl, and with tools.call or tools.search in place of an action name when the kernel refuses the call that runs them, and the cell can catch each and go on",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [replAliasPlugin],
          cell(
            S1,
            dir,
            `${why}
const names = (await tools.search("cell kernel")).map(({ name }) => name);
const searched = await tools.search("refused").then(() => "resolved", (error) => error.message);
console.log(JSON.stringify([
  await why("tool_search", { query: "x" }),
  await why("tool_run", { name: "bash", args: {} }),
  await why("repl", { code: "1" }),
  names.includes("pico_repl_run"),
  await why("pico_repl_run", { code: "1" }),
  await why("refused", {}),
  searched,
]));
"went on"`,
          ),
          Hooks.on(
            KernelApi.hooks["action-call"],
            (value) => {
              const input = Object(value.decision._tag === "Continue" ? value.decision.input : {});
              return (value.call.action === ToolsApi.actions.run.name &&
                input.name === "refused") ||
                (value.call.action === ToolsApi.actions.search.name && input.query === "refused")
                ? Effect.die("the rule file is missing")
                : Effect.succeed(value);
            },
            { stage: "extend" },
          ),
        );
        expect(result.failed).toBe(false);
        expect(printed(result.text)).toStrictEqual([
          "tool_search cannot run in a cell; use tools.search(query), which answers an array and searches eager and deferred tools",
          "tool_run cannot run in a cell; call the deferred tool by its name with tools.call(name, input), which calls deferred tools too",
          "repl cannot run in a cell; run the code in this cell instead",
          true,
          "pico_repl_run denied: repl cannot run in a cell; run the code in this cell instead",
          "tools.call did not run, because the pico/kernel/action-call handler of test/ui failed; the details are in pico's log",
          "tools.search did not run, because the pico/kernel/action-call handler of test/ui failed; the details are in pico's log",
        ]);
        expect(result.text.split("\n").slice(1)).toStrictEqual(['"went on"', "[ok]"]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "run at most 4 at once in a cell, and the fifth when one ends, and count no time a cell waits on them toward the cell's timeout",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          cell(
            S1,
            dir,
            'console.log(JSON.stringify(await Promise.all([1, 2, 3, 4, 5].map(() => tools.call("probe_wait", { ms: 700 })))))',
            { timeout: 1 },
          ),
        );
        expect(result).toStrictEqual({
          failed: false,
          text: `${JSON.stringify(Array(5).fill({ waited: 700 }))}\n[ok]`,
        });
        expect(probe.counts.most).toBe(4);
      }).pipe(Effect.scoped),
  );
});
