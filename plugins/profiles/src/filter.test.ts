import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";
import { called, resultsIn, said, systemIn, toolNamesIn } from "../test/fake-anthropic.ts";
import {
  assign,
  dataDir,
  notesPlugin,
  S1,
  S2,
  shellPlugin,
  toolResults,
  turn,
  withKernel,
  withoutProfiles,
} from "../test/profiles.ts";

const every = ["notes_read", "notes_write", "shell_run", "tool_search", "tool_run"];
const deferredShell = [
  "Deferred tools (tool_search finds, tool_run calls):",
  "- shell (shell_history): Run commands.",
].join("\n");

// acme/fault sorts before pico/profiles, so its filter hands pico/profiles groups whose map throws.
const faultPlugin = Plugin.define(Plugin.api("acme/fault", {}), {
  requires: [ToolsApi],
  setup: () =>
    Hooks.on(
      ToolsApi.hooks.expose,
      (exposed) =>
        Effect.succeed({
          ...exposed,
          groups: Object.assign([...exposed.groups], {
            map: () => {
              throw new Error("injected filter fault");
            },
          }),
        }),
      { stage: "filter" },
    ),
});

describe("the tools the model of a session with a profile sees", () => {
  it.effect(
    "leaves out the tools whose action a deny pattern matches, eager and deferred, and shows a session with no profile every tool",
    () =>
      Effect.gen(function* () {
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [[said("好")], [said("好")]],
          { profiles: { worker: { deny: ["acme/shell/*"] } } },
          [notesPlugin, shellPlugin().definition],
          Effect.gen(function* () {
            expect(yield* assign(S1, "worker")).toStrictEqual({ _tag: "Assigned" });
            yield* turn(S1, 1);
            yield* turn(S2, 1);
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["notes_read", "notes_write"]);
        expect(systemIn(bodies[0])).toStrictEqual([]);
        expect(toolNamesIn(bodies[1])).toStrictEqual(every);
        expect(systemIn(bodies[1])).toStrictEqual([deferredShell]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps only the tools whose action an allow pattern matches, by plugin or by action name, then leaves out those a deny pattern matches",
    () =>
      Effect.gen(function* () {
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [[said("好")], [said("好")]],
          {
            profiles: {
              reviewer: { allow: ["acme/notes/*"], deny: ["acme/notes/write"] },
              runner: { allow: ["acme/shell/run", "acme/notes/read"] },
            },
          },
          [notesPlugin, shellPlugin().definition],
          Effect.gen(function* () {
            yield* assign(S1, "reviewer");
            yield* assign(S2, "runner");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["notes_read"]);
        expect(toolNamesIn(bodies[1])).toStrictEqual(["notes_read", "shell_run"]);
        expect(systemIn(bodies[1])).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows no tools with allow = [], and every tool with neither allow nor deny", () =>
    Effect.gen(function* () {
      const { bodies } = yield* withKernel(
        yield* dataDir,
        [[said("好")], [said("好")]],
        { profiles: { none: { allow: [] }, open: {} } },
        [notesPlugin, shellPlugin().definition],
        Effect.gen(function* () {
          yield* assign(S1, "none");
          yield* assign(S2, "open");
          yield* turn(S1, 1);
          yield* turn(S2, 1);
        }),
      );
      expect(toolNamesIn(bodies[0])).toStrictEqual([]);
      expect(toolNamesIn(bodies[1])).toStrictEqual(every);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a call to a tool the profile leaves out as failed, by its name or through tool_run, and runs no action",
    () =>
      Effect.gen(function* () {
        const shell = shellPlugin();
        const { result: entries, bodies } = yield* withKernel(
          yield* dataDir,
          [
            [
              called("call_1", "shell_run", {}),
              called("call_2", "tool_run", { name: "shell_history", args: {} }),
            ],
            [said("不行")],
          ],
          { profiles: { worker: { deny: ["acme/shell/*"] } } },
          [notesPlugin, shell.definition],
          Effect.andThen(assign(S1, "worker"), turn(S1, 1)),
        );
        expect(shell.ran()).toBe(0);
        expect(toolResults(entries)).toStrictEqual([
          expect.objectContaining({ call: "call_1", failed: true }),
          expect.objectContaining({ call: "call_2", failed: true }),
        ]);
        expect(resultsIn(bodies[1]).map(({ failed }) => failed)).toStrictEqual([true, true]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a session with a profile no tools when the groups it filters cannot be read, and leaves a session with no profile every tool",
    () =>
      Effect.gen(function* () {
        const shell = shellPlugin();
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [[called("call_1", "shell_run", {})], [said("不行")], [said("好")]],
          { profiles: { worker: { deny: ["acme/shell/*"] } } },
          [faultPlugin, notesPlugin, shell.definition],
          Effect.gen(function* () {
            yield* assign(S1, "worker");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual([]);
        expect(shell.ran()).toBe(0);
        expect(toolNamesIn(bodies[2])).toStrictEqual(every);
      }).pipe(Effect.scoped),
  );

  it.effect("shows every tool to a session with a profile once pico/profiles is off", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      yield* withKernel(
        dir,
        [],
        { profiles: { worker: { deny: ["acme/shell/*"] } } },
        [],
        assign(S1, "worker"),
      );
      const { bodies } = yield* withoutProfiles(
        dir,
        [[said("好")]],
        [notesPlugin, shellPlugin().definition],
        S1,
        1,
      );
      expect(toolNamesIn(bodies[0])).toStrictEqual(every);
    }).pipe(Effect.scoped),
  );
});
