import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { files } from "@usepico/files";
import { jobs } from "@usepico/jobs";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { shell } from "@usepico/shell";
import { ToolsApi } from "@usepico/tools/api";
import { called, said, systemIn, toolNamesIn } from "../test/fake-anthropic.ts";
import { assign, dataDir, S1, S2, S3, toolResults, turn, withKernel } from "../test/profiles.ts";

const LaterApi = Plugin.api("acme/later", {
  actions: { list: Action.query({ description: "List what is left.", output: Schema.String }) },
});

// acme/later's deferred tool keeps tool_search and tool_run in a request.
const later = Plugin.define(LaterApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.as(
      Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) =>
          Effect.succeed({
            ...exposed,
            groups: [
              ...exposed.groups,
              {
                group: "later",
                description: "Keeps what is left for later.",
                tools: [
                  { tool: "later_list", action: LaterApi.actions.list.name, mode: "deferred" },
                ],
              } as const,
            ],
          }),
        { stage: "extend" },
      ),
      { list: { run: () => Effect.succeed("nothing left") } },
    ),
});

const settings = {
  profiles: {
    worker: { deny: ["pico/shell/*"] },
    reviewer: { allow: ["pico/files/*"], deny: ["pico/files/write"] },
  },
};

const exists = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.exists(path);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

describe("the first-party tools a session with a profile sees", () => {
  it.effect(
    "leave out pico/shell's for a profile that denies it and keep pico/files' and pico/jobs', show a session with no profile every one, keep only the allowed pico/files tools, and answer a call to bash, by name or through tool_run, as failed without running it",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { result, bodies } = yield* withKernel(
          dir,
          [
            [
              called("call_1", "bash", { command: "touch by-name" }),
              called("call_2", "tool_run", { name: "bash", args: { command: "touch by-run" } }),
              called("call_3", "tool_run", { name: "later_list", args: {} }),
            ],
            [said("好")],
            [said("好")],
            [said("好")],
          ],
          settings,
          [files, jobs, shell, later],
          Effect.gen(function* () {
            yield* assign(S1, "worker");
            yield* assign(S3, "reviewer");
            const entries = yield* turn(S1, 1, "跑一下", dir);
            yield* turn(S2, 1, "有什么工具", dir);
            yield* turn(S3, 1, "有什么工具", dir);
            return entries;
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual([
          "cancel",
          "edit",
          "jobs",
          "read",
          "wait",
          "write",
          "tool_search",
          "tool_run",
        ]);
        expect(systemIn(bodies[0])).toContainEqual(expect.stringContaining("later_list"));
        expect(toolNamesIn(bodies[2])).toStrictEqual([
          "bash",
          "cancel",
          "edit",
          "jobs",
          "read",
          "wait",
          "write",
          "tool_search",
          "tool_run",
        ]);
        expect(toolNamesIn(bodies[3])).toStrictEqual(["edit", "read"]);
        expect(toolResults(result)).toStrictEqual([
          expect.objectContaining({ call: "call_1", failed: true }),
          expect.objectContaining({ call: "call_2", failed: true }),
          expect.objectContaining({ call: "call_3", failed: false, text: "nothing left" }),
        ]);
        expect(yield* exists(`${dir}/by-name`)).toBe(false);
        expect(yield* exists(`${dir}/by-run`)).toBe(false);
      }).pipe(Effect.scoped),
  );
});
