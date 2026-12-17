import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Actions, Decision, Hooks, KernelApi } from "@usepico/kernel-api";
import { ProfilesApi } from "@usepico/profiles/api";
import { ToolsApi } from "@usepico/tools/api";
import { ShellApi } from "@usepico/shell/api";
import { called, said, toolSchemasIn } from "../test/fake-anthropic.ts";
import {
  ask,
  cell,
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
    "are what the model gets the repl tool for, with code, reset and timeout as its input, and tools.call answers a tool's action output as it is, run in the session's working directory",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const code =
          'const r = await tools.call("bash", { command: "pwd" }); console.log(JSON.stringify(r))';
        const { result, bodies } = yield* withKernel(
          dir,
          [[called("call_1", "repl", { code })], [said("好")]],
          [],
          Effect.gen(function* () {
            yield* ask(S1, dir, "在哪个目录");
            const entries = yield* until(S1, runEnds(1));
            const direct = yield* Actions.call(ShellApi.actions.run, { command: "pwd", cwd: dir });
            const fs = yield* FileSystem.FileSystem;
            const real = yield* Effect.orDie(fs.realPath(dir));
            return { entries, direct, real };
          }).pipe(Effect.provide(BunFileSystem.layer)),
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
        const [answer] = toolResults(result.entries);
        expect(answer).toMatchObject({ failed: false, action: "pico/repl/run" });
        const text = String(Object(answer).text);
        expect(printed(text)).toStrictEqual(result.direct);
        expect(Object(result.direct).output).toBe(`${result.real}\n`);
      }).pipe(Effect.scoped),
  );

  it.live(
    "tools.search answers the matching eager and deferred tools as name, description and input schema, without repl",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.all([
            cell(S1, dir, 'console.log(JSON.stringify(await tools.search("bash")))'),
            cell(S1, dir, 'console.log(JSON.stringify(await tools.search("printer note")))'),
            cell(
              S1,
              dir,
              '(await tools.search("cell kernel")).map(({ name }) => name).includes("repl")',
            ),
          ]),
        );
        const [bash, note, repl] = result;
        const bashFound = printed(bash?.text ?? "");
        expect(Array.isArray(bashFound)).toBe(true);
        const first = Object(Object(bashFound)[0]);
        expect(Object.keys(first)).toStrictEqual(["name", "description", "input"]);
        expect(first.name).toBe("bash");
        expect(first.input).toMatchObject({
          type: "object",
          properties: { command: { type: "string" } },
        });
        expect(Object.keys(first.input.properties)).not.toContain("cwd");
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
        expect(repl).toStrictEqual({ failed: false, text: "false\n[ok]" });
      }).pipe(Effect.scoped),
  );

  it.live(
    "leave out a tool the session's profile hides, as tools.call does a name no tool has, and reject a call with invalid input with the validation error",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const calls = `${why}
console.log(JSON.stringify([
  await why("probe_note", { text: "x" }),
  await why("no_such_tool", {}),
  await why("bash", {}),
  (await tools.search("printer note")).map(({ name }) => name).includes("probe_note"),
]))`;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            yield* Actions.call(ProfilesApi.actions.assign, { session: S2, profile: "no-notes" });
            return yield* Effect.all([cell(S1, dir, calls), cell(S2, dir, calls)]);
          }),
        );
        const [open, hidden] = result.map(({ text }) => printed(text));
        const unknownTo = (name: string) =>
          new RegExp(String.raw`^No tool ${name}\. Closest: (?!.*probe_note)\w+, \w+, \w+$`, "u");
        const invalid = 'bash invalid: invalid input for bash: Missing key at ["command"]';
        expect(open).toStrictEqual([
          "resolved",
          expect.stringMatching(unknownTo("no_such_tool")),
          invalid,
          true,
        ]);
        expect(hidden).toStrictEqual([
          expect.stringMatching(unknownTo("probe_note")),
          expect.stringMatching(unknownTo("no_such_tool")),
          invalid,
          false,
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "reject tool_search, tool_run and repl with the way to do it in a cell, which the cell can catch and go on",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          cell(
            S1,
            dir,
            `${why}
console.log(JSON.stringify([
  await why("tool_search", { query: "x" }),
  await why("tool_run", { name: "bash", args: {} }),
  await why("repl", { code: "1" }),
]));
"went on"`,
          ),
        );
        expect(result.failed).toBe(false);
        expect(printed(result.text)).toStrictEqual([
          "tool_search cannot run in a cell; use tools.search(query), which answers an array and searches eager and deferred tools",
          "tool_run cannot run in a cell; call the deferred tool by its name with tools.call(name, input), which calls deferred tools too",
          "repl cannot run in a cell; run the code in this cell instead",
        ]);
        expect(result.text.split("\n").slice(1)).toStrictEqual(['"went on"', "[ok]"]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "run under the repl's call, which the action-call hook sees under the model's tool call, and a call it blocks rejects in the cell",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen: Array<unknown> = [];
        const code = `const ok = await tools.call("bash", { command: "echo hi" });
let blocked = "resolved";
try {
  await tools.call("bash", { command: "touch blocked" });
} catch (error) {
  blocked = error.message;
}
console.log(JSON.stringify({ ok: ok.output, blocked }))`;
        const { result } = yield* withKernel(
          dir,
          [[called("call_1", "repl", { code })], [said("好")]],
          [],
          Effect.andThen(ask(S1, dir, "跑一下"), until(S1, runEnds(1))),
          Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              Effect.sync(() => {
                if (value.call.action !== ShellApi.actions.run.name) return value;
                seen.push({
                  by: value.call.by,
                  chain: value.call.chain.map(({ action, by }) => ({ action, by })),
                });
                return value.decision._tag === "Continue" &&
                  Object(value.decision.input).command === "touch blocked"
                  ? { call: value.call, decision: Decision.block("no touching in a cell") }
                  : value;
              }),
            { stage: "extend" },
          ),
        );
        const chain = [
          { action: "pico/repl/run", by: "pico/tools" },
          { action: "pico/tools/run", by: "pico/repl" },
        ];
        expect(seen).toStrictEqual([
          { by: "pico/tools", chain },
          { by: "pico/tools", chain },
        ]);
        const [answer] = toolResults(result);
        expect(printed(String(Object(answer).text))).toStrictEqual({
          ok: "hi\n",
          blocked: "bash denied: no touching in a cell",
        });
      }).pipe(Effect.scoped),
  );

  it.live("run at most 4 at once in a cell, and the fifth when one ends", () =>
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
          'const waits = await Promise.all([1, 2, 3, 4, 5].map(() => tools.call("probe_wait", { ms: 300 }))); waits.length',
        ),
      );
      expect(result).toStrictEqual({ failed: false, text: "5\n[ok]" });
      expect(probe.counts.most).toBe(4);
    }).pipe(Effect.scoped),
  );

  it.live("count no time a cell waits on them toward the cell's timeout", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const probe = yield* probePlugin;
      const { result } = yield* withKernel(
        dir,
        [],
        [probe.definition],
        cell(S1, dir, '(await tools.call("probe_wait", { ms: 1500 })).waited', { timeout: 1 }),
      );
      expect(result).toStrictEqual({ failed: false, text: "1500\n[ok]" });
    }).pipe(Effect.scoped),
  );

  it.live("count the time a cell computes beside a call it never awaits toward its timeout", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const probe = yield* probePlugin;
      const { result } = yield* withKernel(
        dir,
        [],
        [probe.definition],
        Effect.gen(function* () {
          const from = yield* Clock.currentTimeMillis;
          const spun = yield* cell(S1, dir, 'tools.call("probe_hang", {}); while (true) {}', {
            timeout: 1,
          });
          return { spun, took: (yield* Clock.currentTimeMillis) - from };
        }),
      );
      expect(result.spun).toStrictEqual({
        failed: true,
        text: "[timed out after 1s of kernel compute; the kernel was killed and the next cell starts a new one]",
      });
      expect(result.took).toBeLessThan(2500);
    }).pipe(Effect.scoped),
  );

  it.live(
    "reject with tools.call or tools.search in place of an action name when the kernel refuses the call that runs them",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          cell(
            S1,
            dir,
            `${why}
let searched = "resolved";
try {
  await tools.search("bash");
} catch (error) {
  searched = error.message;
}
console.log(JSON.stringify([await why("bash", { command: "pwd" }), searched]))`,
          ),
          Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              value.call.action === ToolsApi.actions.run.name ||
              value.call.action === ToolsApi.actions.search.name
                ? Effect.die("the rule file is missing")
                : Effect.succeed(value),
            { stage: "extend" },
          ),
        );
        expect(printed(result.text)).toStrictEqual([
          "tools.call did not run, because the pico/kernel/action-call handler of test/ui failed; the details are in pico's log",
          "tools.search did not run, because the pico/kernel/action-call handler of test/ui failed; the details are in pico's log",
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "reject the repl tool of the cell's own session under the name it was renamed to, as they do repl",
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
console.log(JSON.stringify([names.includes("pico_repl_run"), await why("pico_repl_run", { code: "1" })]))`,
          ),
        );
        expect(printed(result.text)).toStrictEqual([
          true,
          "pico_repl_run denied: repl cannot run in a cell; run the code in this cell instead",
        ]);
      }).pipe(Effect.scoped),
  );
});
