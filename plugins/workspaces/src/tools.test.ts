import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { LoopApi } from "@usepico/loop/api";
import { Actions } from "@usepico/kernel-api";
import {
  asUi,
  calls,
  create,
  I2,
  list,
  results,
  runEnds,
  S1,
  type Settings,
  started,
  tempDir,
  text,
} from "../test/workspaces.ts";

const deferredPart = [
  "Deferred tools (tool_search finds, tool_run calls):",
  "- workspaces (workspace_create, workspace_list, workspace_patch): Create, list and change workspaces: named groups of sessions, each with the project folders its sessions work on.",
].join("\n");

const json = (result: string | undefined) =>
  Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(result ?? "");

const foundTools = (found: string) =>
  [...found.matchAll(/^(\S+) \(pico\/[^)]+\): /gmu)].map(([, tool = ""]) => tool);

const searchAndList = (settings: Settings) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    return yield* asUi(
      dir,
      ({ answer }) =>
        Effect.gen(function* () {
          const w = yield* create("pico", ["/x"]);
          yield* started(S1, "/tmp/w");
          const first = yield* answer(calls("tool_search", { query: "workspace open of" }));
          yield* answer(text("搜好了"));
          yield* runEnds(S1, 1);
          yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "list" });
          yield* answer(calls("tool_run", { name: "workspace_list", args: {} }));
          yield* answer(
            calls("tool_run", {
              name: "workspace_create",
              args: { name: "made", projects: ["/m"] },
            }),
          );
          yield* answer(
            calls("tool_run", { name: "workspace_patch", args: { id: w, name: "renamed" } }),
          );
          yield* answer(text("好"));
          yield* runEnds(S1, 2);
          return {
            w,
            system: first.system ?? [],
            tools: (first.tools ?? []).map(({ name }) => name),
            results: yield* results(S1),
            stored: yield* list(),
          };
        }),
      settings,
    );
  });

describe("the workspaces tools", () => {
  it.effect(
    "are deferred tools under one workspaces group with tools = true: tool_search finds create, list and patch, and tool_run of workspace_list answers the workspaces",
    () =>
      Effect.gen(function* () {
        const { w, system, tools, results, stored } = yield* searchAndList({ tools: true });
        expect(system).toStrictEqual([deferredPart]);
        expect(tools).toStrictEqual(["tool_search", "tool_run"]);
        const [found, listed, created, patched] = results;
        expect(foundTools(found ?? "").toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
          "workspace_create",
          "workspace_list",
          "workspace_patch",
        ]);
        expect(yield* json(listed)).toStrictEqual([
          { id: w, name: "pico", projects: ["/x"], archived: false },
        ]);
        const made = stored.find(({ name }) => name === "made")?.id;
        expect(yield* json(created)).toStrictEqual({ id: made });
        expect(yield* json(patched)).toStrictEqual({ _tag: "Patched" });
        expect(stored).toStrictEqual([
          { id: w, name: "renamed", projects: ["/x"], archived: false },
          { id: made, name: "made", projects: ["/m"], archived: false },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are not tools at all by default: tool_search finds none and tool_run finds no workspace_list",
    () =>
      Effect.gen(function* () {
        const { w, system, tools, results, stored } = yield* searchAndList({});
        expect(system).toStrictEqual([]);
        expect(tools).toStrictEqual([]);
        expect(results).toStrictEqual([
          "No match.",
          "No tool workspace_list.",
          "No tool workspace_create.",
          "No tool workspace_patch.",
        ]);
        expect(stored).toStrictEqual([{ id: w, name: "pico", projects: ["/x"], archived: false }]);
      }).pipe(Effect.scoped),
  );

  it.effect("are not tools with tools = false", () =>
    Effect.gen(function* () {
      const { system, tools } = yield* searchAndList({ tools: false });
      expect(system).toStrictEqual([]);
      expect(tools).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
