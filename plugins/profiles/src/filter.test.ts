import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { files } from "@usepico/files";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { called, said, systemIn, toolNamesIn } from "@usepico/pi/testing";
import {
  assign,
  tempDir,
  notesPlugin,
  S1,
  S2,
  S3,
  shellPlugin,
  toolResults,
  turn,
  withKernel,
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
      ToolsApi.hooks["session-tools"],
      (value) =>
        Effect.succeed({
          ...value,
          groups: Object.assign([...value.groups], {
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
    "leaves out the tools whose action a deny pattern matches, eager and deferred, and shows a session with no profile every tool; a call to a tool it leaves out, by its name or through tool_run, fails and runs no action",
    () =>
      Effect.gen(function* () {
        const shell = shellPlugin();
        const { result, bodies } = yield* withKernel(
          yield* tempDir,
          [
            [
              called("call_1", "shell_run", {}),
              called("call_2", "tool_run", { name: "shell_history", args: {} }),
            ],
            [said("不行")],
            [said("好")],
          ],
          { profiles: { worker: { deny: ["acme/shell/*"] } } },
          [notesPlugin, shell.definition],
          Effect.gen(function* () {
            expect(yield* assign(S1, "worker")).toStrictEqual({ _tag: "Assigned" });
            const entries = yield* turn(S1, 1);
            yield* turn(S2, 1);
            return entries;
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["notes_read", "notes_write"]);
        expect(systemIn(bodies[0])).toStrictEqual([]);
        expect(shell.ran()).toBe(0);
        expect(toolResults(result)).toStrictEqual([
          expect.objectContaining({ call: "call_1", failed: true }),
          expect.objectContaining({ call: "call_2", failed: true }),
        ]);
        expect(toolNamesIn(bodies[2])).toStrictEqual(every);
        expect(systemIn(bodies[2])).toStrictEqual([deferredShell]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps only the tools whose action an allow pattern matches, by plugin or by action name, then leaves out those a deny pattern matches; shows no tools with allow = [], and every tool with neither allow nor deny",
    () =>
      Effect.gen(function* () {
        const { bodies } = yield* withKernel(
          yield* tempDir,
          [[said("好")], [said("好")], [said("好")], [said("好")]],
          {
            profiles: {
              reviewer: { allow: ["acme/notes/*"], deny: ["acme/notes/write"] },
              runner: { allow: ["acme/shell/run", "acme/notes/read", "acme/notes/wr"] },
              none: { allow: [] },
              open: {},
            },
          },
          [notesPlugin, shellPlugin().definition],
          Effect.gen(function* () {
            yield* assign(S1, "reviewer");
            yield* assign(S2, "runner");
            yield* assign(S3, "none");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
            yield* turn(S3, 1);
            yield* assign(S3, "open");
            yield* turn(S3, 2);
          }),
        );
        expect(bodies.map(toolNamesIn)).toStrictEqual([
          ["notes_read"],
          ["notes_read", "shell_run"],
          [],
          every,
        ]);
        expect(systemIn(bodies[1])).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a session with a profile no tools when the groups it filters cannot be read, and leaves a session with no profile every tool",
    () =>
      Effect.gen(function* () {
        const shell = shellPlugin();
        const { bodies } = yield* withKernel(
          yield* tempDir,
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

  it.effect(
    "tells a session whose profile denies pico/files/read nothing of what its readers read",
    () =>
      Effect.gen(function* () {
        const { bodies } = yield* withKernel(
          yield* tempDir,
          [[said("好")], [said("好")]],
          { profiles: { worker: { deny: ["pico/files/read"] } } },
          [files],
          Effect.gen(function* () {
            yield* assign(S1, "worker");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
          }),
        );
        expect(bodies.map(toolNamesIn)).toStrictEqual([
          ["edit", "write"],
          ["edit", "read", "write"],
        ]);
        const [denied, open] = bodies.map((body) => JSON.stringify(body));
        expect(denied).not.toContain("shown as images");
        expect(open).toContain("PNG, JPEG, GIF and WebP images, shown as images");
      }).pipe(Effect.scoped),
  );

  it.effect("hands the final handlers of session-tools only the tools the profile keeps", () =>
    Effect.gen(function* () {
      const seen: Array<ReadonlyArray<ToolGroup>> = [];
      const observer = Plugin.define(Plugin.api("acme/observer", {}), {
        requires: [ToolsApi],
        setup: () =>
          Hooks.on(
            ToolsApi.hooks["session-tools"],
            (value) => Effect.sync(() => (seen.push(value.groups), value)),
            { stage: "final" },
          ),
      });
      yield* withKernel(
        yield* tempDir,
        [[said("好")]],
        { profiles: { worker: { deny: ["acme/shell/*"] } } },
        [observer, notesPlugin, shellPlugin().definition],
        Effect.andThen(assign(S1, "worker"), turn(S1, 1)),
      );
      expect(seen.flat().flatMap(({ tools }) => tools.map(({ tool }) => tool))).toStrictEqual([
        "notes_read",
        "notes_write",
      ]);
    }).pipe(Effect.scoped),
  );
});
